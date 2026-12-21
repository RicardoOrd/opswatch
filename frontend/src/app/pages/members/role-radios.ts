import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { Role } from '../../core/permissions/permissions';
import { ErrorGlyph } from '../../shared/ui/error-glyph';
import { labelOf } from '../../shared/ui/status';

let nextId = 0;

/** What each role can do, in the words of the interface (the dialog of a role and the invitation). */
export const ROLE_DESCRIPTIONS: Readonly<Record<Role, string>> = {
  OWNER: 'Everything, including deleting the organization and managing owners and admins.',
  ADMIN: 'Manages projects, monitors, channels and members, and reads the audit log.',
  MEMBER: 'Works with monitors and incidents, and sees the notification channels.',
  VIEWER: 'Sees projects, monitors and incidents.',
};

/**
 * The group of radios `Role`: one per role offered, each with what it allows as its description. The
 * chosen role is the `value` of the parent (two-way); an `error` marks the group the way a field is marked.
 */
@Component({
  selector: 'ow-role-radios',
  imports: [ErrorGlyph],
  template: `
    <fieldset
      class="role-group"
      [attr.aria-invalid]="error() ? 'true' : null"
      [attr.aria-describedby]="error() ? id + '-error' : null"
      [attr.tabindex]="error() ? -1 : null"
    >
      <legend class="field-label">{{ legend() }}</legend>
      @for (role of roles(); track role) {
        <div class="role-option">
          <input
            type="radio"
            class="role-input"
            [id]="id + '-' + role"
            [name]="id"
            [value]="role"
            [checked]="value() === role"
            [attr.aria-describedby]="id + '-' + role + '-desc'"
            (change)="value.set(role)"
          />
          <label class="role-name" [for]="id + '-' + role">{{ label(role) }}</label>
          <p class="role-desc" [id]="id + '-' + role + '-desc'">{{ description(role) }}</p>
        </div>
      }
      @if (error(); as message) {
        <p class="field-error" [id]="id + '-error'">
          <ow-error-glyph />
          <span>{{ message }}</span>
        </p>
      }
    </fieldset>
  `,
  styles: `
    :host {
      display: block;
    }
    .role-group {
      min-width: 0;
      margin: 0 0 var(--s4);
      padding: 0;
      border: 0;
    }
    .role-group legend {
      padding: 0;
      margin-bottom: var(--s2);
    }
    .role-option {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      column-gap: var(--s3);
      align-items: start;
      padding: var(--s2) 0;
    }
    .role-input {
      width: 20px;
      height: 20px;
      margin: 2px 0 0;
      accent-color: var(--ink);
    }
    .role-name {
      font-weight: 600;
      cursor: pointer;
    }
    .role-desc {
      grid-column: 2;
      margin: var(--s1) 0 0;
      color: var(--ink-2);
      font-size: 14px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoleRadios {
  readonly roles = input.required<readonly Role[]>();
  readonly legend = input('Role');
  readonly error = input<string | undefined>();
  readonly value = model<Role | null>(null);

  protected readonly id = `ow-roles-${nextId++}`;

  protected label(role: Role): string {
    return labelOf(role);
  }

  protected description(role: Role): string {
    return ROLE_DESCRIPTIONS[role];
  }
}
