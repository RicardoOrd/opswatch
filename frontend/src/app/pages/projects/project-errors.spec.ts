import { describe, expect, it } from 'vitest';
import { buildProjectPatch, projectFieldErrors } from './project-errors';

describe('buildProjectPatch', () => {
  const initial = { name: 'Production', description: 'Live services' };

  it('is empty when nothing changed', () => {
    expect(buildProjectPatch(initial, { name: ' Production ', description: 'Live services' })).toEqual(
      {},
    );
  });

  it('carries only what changed', () => {
    expect(buildProjectPatch(initial, { name: 'Prod', description: 'Live services' })).toEqual({
      name: 'Prod',
    });
    expect(buildProjectPatch(initial, { name: 'Production', description: 'Edge' })).toEqual({
      description: 'Edge',
    });
  });

  it('sends null to remove a description that was emptied', () => {
    expect(buildProjectPatch(initial, { name: 'Production', description: '  ' })).toEqual({
      description: null,
    });
  });

  it('does not send a description that was empty and still is', () => {
    expect(
      buildProjectPatch({ name: 'A', description: '' }, { name: 'A', description: '' }),
    ).toEqual({});
  });
});

describe('projectFieldErrors', () => {
  it('marks the name when a 409 says it is taken, and leaves other errors alone', () => {
    expect(
      projectFieldErrors({ status: 409, code: 'conflict', errors: [] }, {})['name'],
    ).toContain('already exists');
    expect(
      projectFieldErrors({ status: 400, code: 'validation-error', errors: [] }, { name: 'x' }),
    ).toEqual({ name: 'x' });
  });
});
