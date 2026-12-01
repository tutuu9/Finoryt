/** First-run setup helpers (pure, so they can be unit-tested without a browser). */
export const MIN_PASSWORD_LENGTH = 12;

export type SetupErrorKey = 'alreadyDone' | 'tokenInvalid' | 'invalid' | 'passwordShort' | 'failed';

/** Maps an API error code (or a client-side check) to a `setup.errors.*` message key. */
export function setupErrorKey(code: string): SetupErrorKey {
  switch (code) {
    case 'SETUP_ALREADY_DONE':
      return 'alreadyDone';
    case 'SETUP_TOKEN_INVALID':
      return 'tokenInvalid';
    case 'VALIDATION_FAILED':
      return 'invalid';
    case 'PASSWORD_TOO_SHORT':
      return 'passwordShort';
    default:
      return 'failed';
  }
}

export interface SetupInput {
  token: string;
  email: string;
  name: string;
  password: string;
}

/** Trims the pasted token/email/name and checks what the browser cannot (password length). */
export function readSetupForm(form: FormData): { input: SetupInput } | { error: SetupErrorKey } {
  const get = (key: string) => String(form.get(key) ?? '');
  const input = {
    token: get('token').trim(),
    email: get('email').trim(),
    name: get('name').trim(),
    password: get('password'),
  };
  if (input.password.length < MIN_PASSWORD_LENGTH) return { error: 'passwordShort' };
  return { input };
}
