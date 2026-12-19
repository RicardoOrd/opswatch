import { FormControl } from '@angular/forms';
import { describe, expect, it } from 'vitest';
import { notBlank, passwordPolicy } from './validators';

describe('passwordPolicy', () => {
  const check = (value: string) => passwordPolicy(new FormControl(value));

  it('accepts 12 characters', () => {
    expect(check('a'.repeat(12))).toBeNull();
  });

  it('rejects 11 characters', () => {
    expect(check('a'.repeat(11))).toEqual({ minlength: true });
  });

  it('leaves an empty value to `required`', () => {
    expect(check('')).toBeNull();
  });

  it('rejects more than 72 bytes of UTF-8, even with fewer characters', () => {
    expect(check('a'.repeat(72))).toBeNull();
    expect(check('a'.repeat(73))).toEqual({ maxbytes: true });
    expect(check('é'.repeat(37))).toEqual({ maxbytes: true });
  });
});

describe('notBlank', () => {
  it('rejects a value of only spaces and accepts the rest', () => {
    expect(notBlank(new FormControl('   '))).toEqual({ required: true });
    expect(notBlank(new FormControl(' Ana '))).toBeNull();
    expect(notBlank(new FormControl(''))).toBeNull();
  });
});
