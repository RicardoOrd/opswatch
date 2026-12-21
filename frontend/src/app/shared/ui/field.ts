import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Icon } from '../icons/icon';
import { ErrorGlyph } from './error-glyph';

let nextId = 0;

/**
 * A labelled text field: label, input, optional help, and an error that is announced by
 * `aria-describedby` and marked with a shape and a border, never by colour alone. A password field
 * gets a button to show the characters. The error shows once the field was touched or the form was
 * submitted, from the first failing validator in `messages`, or from `serverError`.
 */
@Component({
  selector: 'ow-field',
  imports: [ReactiveFormsModule, Icon, ErrorGlyph],
  template: `
    <div class="field">
      <label class="field-label" [class.visually-hidden]="hideLabel()" [for]="id">{{
        label()
      }}</label>
      <div class="field-control">
        @if (multiline()) {
          <textarea
            class="input textarea"
            rows="3"
            [id]="id"
            [formControl]="control()"
            [attr.aria-invalid]="error() ? 'true' : null"
            [attr.aria-describedby]="describedBy()"
          ></textarea>
        } @else {
        <input
          class="input"
          [class.mono]="mono()"
          [class.input-with-action]="password()"
          [class.input-with-unit]="!!unit()"
          [attr.inputmode]="inputmode() ?? (type() === 'email' ? 'email' : null)"
          [id]="id"
          [formControl]="control()"
          [type]="password() && revealed() ? 'text' : type()"
          [attr.autocomplete]="autocomplete()"
          [attr.placeholder]="placeholder() || null"
          [attr.maxlength]="maxlength() ?? null"
          [attr.aria-invalid]="error() ? 'true' : null"
          [attr.aria-describedby]="describedBy()"
          [attr.spellcheck]="type() === 'text' && !mono() ? null : 'false'"
          autocapitalize="off"
        />
        }
        @if (unit(); as suffix) {
          <span class="field-unit mono" aria-hidden="true">{{ suffix }}</span>
        }
        @if (password()) {
          <span class="field-action">
            <button
              type="button"
              class="icon-button"
              [attr.aria-label]="revealed() ? 'Hide characters' : 'Show characters'"
              [attr.aria-pressed]="revealed()"
              (click)="revealed.set(!revealed())"
            >
              <ow-icon [name]="revealed() ? 'eye-slash' : 'eye'" />
            </button>
          </span>
        }
      </div>
      @if (hint()) {
        <p class="field-help" [id]="id + '-hint'">{{ hint() }}</p>
      }
      @if (error(); as message) {
        <p class="field-error" [id]="id + '-error'">
          <ow-error-glyph />
          <span>{{ message }}</span>
        </p>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Field {
  readonly label = input.required<string>();
  readonly control = input.required<FormControl<string>>();
  readonly type = input<'text' | 'email' | 'password'>('text');
  readonly autocomplete = input<string>();
  readonly placeholder = input<string>();
  readonly hint = input<string>();
  /** The label stays for assistive technology but is not drawn (the page has its own heading). */
  readonly hideLabel = input(false);
  /** A unit drawn inside the box, after the value (`s`, `ms`, `checks`). */
  readonly unit = input<string>();
  readonly inputmode = input<string>();
  /** Data (a URL, a number) is set in the monospace face. */
  readonly mono = input(false);
  readonly multiline = input(false);
  /** The `maxlength` of the box (the browser stops the typing; the page still validates). */
  readonly maxlength = input<number>();
  /** Message by validator key (`required`, `email`, `minlength`…). */
  readonly messages = input<Readonly<Record<string, string>>>({});
  /** True once the form was submitted: errors show even in an untouched field. */
  readonly submitted = input(false);
  /** An error the server reported for this field (the page clears it when the user edits the form). */
  readonly serverError = input<string | undefined>();

  protected readonly id = `ow-field-${nextId++}`;
  protected readonly revealed = signal(false);
  protected readonly password = computed(() => this.type() === 'password');

  protected error(): string | null {
    const control = this.control();
    const server = this.serverError();
    if (server) {
      return server;
    }
    if (!control.invalid || !(control.touched || this.submitted())) {
      return null;
    }
    const messages = this.messages();
    const key = Object.keys(control.errors ?? {}).find((k) => messages[k] !== undefined);
    return key ? (messages[key] ?? null) : 'This value is not valid.';
  }

  protected describedBy(): string | null {
    const ids: string[] = [];
    if (this.hint()) ids.push(`${this.id}-hint`);
    if (this.error()) ids.push(`${this.id}-error`);
    return ids.length > 0 ? ids.join(' ') : null;
  }
}
