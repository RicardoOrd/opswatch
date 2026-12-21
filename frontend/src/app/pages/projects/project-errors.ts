import { Problem } from '../../core/problem/problem';

/** A `409 conflict` on a project is a name already taken in the organization: the field says so. */
export function projectFieldErrors(
  problem: Problem,
  fields: Record<string, string>,
): Record<string, string> {
  if (problem.status === 409 && problem.code === 'conflict') {
    return { ...fields, name: fields['name'] ?? 'A project with this name already exists.' };
  }
  return fields;
}

/** The fields of the project form, as the text boxes hold them. */
export type ProjectFormValue = { readonly name: string; readonly description: string };

/**
 * The body of a `PATCH` of a project: only what changed. A description that had text and was
 * emptied goes as `null`, which removes it. An empty object means nothing to send.
 */
export function buildProjectPatch(
  initial: ProjectFormValue,
  current: ProjectFormValue,
): { name?: string; description?: string | null } {
  const body: { name?: string; description?: string | null } = {};
  const name = current.name.trim();
  if (name !== initial.name) body.name = name;
  const description = current.description.trim();
  if (description !== initial.description) {
    body.description = description === '' ? null : description;
  }
  return body;
}
