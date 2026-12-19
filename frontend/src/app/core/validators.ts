import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

/** The API's rule for a password: at least 12 characters and at most 72 bytes in UTF-8. */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_BYTES = 72;

export const passwordPolicy: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const value = typeof control.value === 'string' ? control.value : '';
  if (value.length === 0) {
    return null; // `required` reports an empty field
  }
  if (value.length < PASSWORD_MIN_LENGTH) {
    return { minlength: true };
  }
  if (new TextEncoder().encode(value).length > PASSWORD_MAX_BYTES) {
    return { maxbytes: true };
  }
  return null;
};

/** A required text that is not only spaces. */
export const notBlank: ValidatorFn = (control: AbstractControl): ValidationErrors | null =>
  typeof control.value === 'string' && control.value.length > 0 && control.value.trim() === ''
    ? { required: true }
    : null;
