import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { button, field, settle, text, type } from '../../testing/dom';
import { ConfirmDialog } from './confirm-dialog';

@Component({
  selector: 'ow-dialog-host',
  imports: [ConfirmDialog],
  template: `
    <button type="button" id="opener" (click)="open.set(true)">Delete</button>
    @if (open()) {
      <ow-confirm-dialog
        title="Delete organization?"
        confirmLabel="Delete organization"
        requireLabel="Organization name"
        [requireText]="required()"
        [busy]="busy()"
        [tone]="tone()"
        [confirmDisabled]="hold()"
        (confirmed)="confirmed = confirmed + 1"
        (dismissed)="open.set(false)"
      >
        <p>This cannot be undone.</p>
      </ow-confirm-dialog>
    }
  `,
})
class DialogHost {
  readonly open = signal(false);
  readonly busy = signal(false);
  readonly required = signal<string | undefined>('CharityLink');
  readonly tone = signal<'danger' | 'primary'>('danger');
  readonly hold = signal(false);
  confirmed = 0;
}

async function openDialog() {
  const fixture = TestBed.createComponent(DialogHost);
  document.body.append(fixture.nativeElement as HTMLElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const opener = root.querySelector<HTMLButtonElement>('#opener') as HTMLButtonElement;
  opener.focus();
  opener.click();
  await settle(fixture);
  return { fixture, root, opener };
}

describe('ConfirmDialog', () => {
  it('opens as a modal dialog named by its title, with Cancel and the confirm button', async () => {
    const { root } = await openDialog();
    const dialog = root.querySelector('dialog') as HTMLDialogElement;

    expect(dialog.open).toBe(true);
    const labelled = dialog.getAttribute('aria-labelledby') ?? '';
    expect(text(root.querySelector(`#${labelled}`))).toBe('Delete organization?');
    expect(button(dialog, 'Cancel')).not.toBeNull();
    expect(button(dialog, 'Delete organization')).not.toBeNull();
  });

  it('keeps the button disabled until the exact name is typed', async () => {
    const { fixture, root } = await openDialog();
    const confirm = button(root, 'Delete organization') as HTMLButtonElement;
    const host = fixture.componentInstance;

    expect(confirm.disabled).toBe(true);
    type(field(root, 'Organization name'), 'charitylink');
    await settle(fixture);
    expect(confirm.disabled).toBe(true);

    type(field(root, 'Organization name'), 'CharityLink');
    await settle(fixture);
    expect(confirm.disabled).toBe(false);
    confirm.click();
    expect(host.confirmed).toBe(1);
  });

  it('is a plain confirmation when no text is required', async () => {
    const { fixture, root } = await openDialog();
    fixture.componentInstance.required.set(undefined);
    await settle(fixture);

    expect(root.querySelector('input')).toBeNull();
    expect((button(root, 'Delete organization') as HTMLButtonElement).disabled).toBe(false);
  });

  it('closes with Cancel and gives the focus back to the button that opened it', async () => {
    const { fixture, root, opener } = await openDialog();

    (button(root, 'Cancel') as HTMLButtonElement).click();
    await settle(fixture);

    expect(root.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes on Escape (the native cancel) without confirming', async () => {
    const { fixture, root } = await openDialog();
    const dialog = root.querySelector('dialog') as HTMLDialogElement;

    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    dialog.dispatchEvent(new Event('close')); // what the browser fires after Esc
    await settle(fixture);

    expect(root.querySelector('dialog')).toBeNull();
    expect(fixture.componentInstance.confirmed).toBe(0);
  });

  it('cannot be cancelled or confirmed while a request is on its way', async () => {
    const { fixture, root } = await openDialog();
    type(field(root, 'Organization name'), 'CharityLink');
    fixture.componentInstance.busy.set(true);
    await settle(fixture);

    expect((button(root, 'Cancel') as HTMLButtonElement).disabled).toBe(true);
    expect((button(root, 'Delete organization') as HTMLButtonElement).disabled).toBe(true);
    const cancel = new Event('cancel', { cancelable: true });
    (root.querySelector('dialog') as HTMLDialogElement).dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
  });

  it('is a danger button by default and a primary one for a choice', async () => {
    const { fixture, root } = await openDialog();
    fixture.componentInstance.required.set(undefined);
    await settle(fixture);
    const confirm = button(root, 'Delete organization') as HTMLButtonElement;
    expect(confirm.classList.contains('btn-danger')).toBe(true);

    fixture.componentInstance.tone.set('primary');
    await settle(fixture);
    expect(confirm.classList.contains('btn-primary')).toBe(true);
    expect(confirm.classList.contains('btn-danger')).toBe(false);
  });

  it('holds the button back while the parent says the choice is not made', async () => {
    const { fixture, root } = await openDialog();
    fixture.componentInstance.required.set(undefined);
    fixture.componentInstance.hold.set(true);
    await settle(fixture);
    const confirm = button(root, 'Delete organization') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    confirm.click();
    expect(fixture.componentInstance.confirmed).toBe(0);
    fixture.componentInstance.hold.set(false);
    await settle(fixture);
    confirm.click();
    expect(fixture.componentInstance.confirmed).toBe(1);
  });
});
