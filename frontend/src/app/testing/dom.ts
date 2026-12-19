/** Small DOM helpers for component tests: find things the way a person (or a screen reader) would. */

export function text(element: Element | null | undefined): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The accessible name of a button or link, simplified: `aria-label`, else its text. */
export function nameOf(element: Element): string {
  return element.getAttribute('aria-label') ?? text(element);
}

export function byName<T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  selector: string,
  name: string | RegExp,
): T | null {
  const found = Array.from(root.querySelectorAll<T>(selector)).find((element) => {
    const label = nameOf(element);
    return typeof name === 'string' ? label === name : name.test(label);
  });
  return found ?? null;
}

export function button(root: ParentNode, name: string | RegExp): HTMLButtonElement | null {
  return byName<HTMLButtonElement>(root, 'button', name);
}

export function link(root: ParentNode, name: string | RegExp): HTMLAnchorElement | null {
  return byName<HTMLAnchorElement>(root, 'a', name);
}

/** The input of the field whose `<label>` has this text. */
export function field(root: ParentNode, label: string): HTMLInputElement | null {
  const found = Array.from(root.querySelectorAll('label')).find((l) => text(l) === label);
  return found?.htmlFor
    ? root.querySelector<HTMLInputElement>(`#${CSS.escape(found.htmlFor)}`)
    : null;
}

export function type(input: HTMLInputElement | null, value: string): void {
  if (!input) throw new Error('field not found');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('blur'));
}

export function heading(root: ParentNode): string {
  return text(root.querySelector('h1'));
}

/** Lets promises and signals settle: a macrotask drains the microtasks, then the view updates. */
export async function settle(fixture: {
  detectChanges(): void;
  whenStable(): Promise<unknown>;
}): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
  await fixture.whenStable();
}
