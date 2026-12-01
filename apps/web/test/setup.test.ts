import { describe, expect, it } from 'vitest';
import en from '../messages/en.json' with { type: 'json' };
import pl from '../messages/pl.json' with { type: 'json' };
import { readSetupForm, setupErrorKey } from '../lib/setup.js';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('first-run setup form', () => {
  it('maps API error codes to message keys present in every locale', () => {
    const codes = ['SETUP_ALREADY_DONE', 'SETUP_TOKEN_INVALID', 'VALIDATION_FAILED', 'PASSWORD_TOO_SHORT', 'HTTP_500'];
    expect(codes.map(setupErrorKey)).toEqual(['alreadyDone', 'tokenInvalid', 'invalid', 'passwordShort', 'failed']);
    for (const messages of [en, pl]) {
      for (const key of codes.map(setupErrorKey)) expect(messages.setup.errors[key]).toBeTruthy();
    }
  });

  it('trims pasted values but keeps the password as typed', () => {
    const res = readSetupForm(
      form({ token: '  abc_-123\n', email: ' owner@example.test ', name: ' Owner ', password: ' twelve chars ' }),
    );
    expect(res).toEqual({
      input: { token: 'abc_-123', email: 'owner@example.test', name: 'Owner', password: ' twelve chars ' },
    });
  });

  it('rejects passwords shorter than 12 characters before calling the API', () => {
    expect(readSetupForm(form({ token: 't', email: 'a@b.test', name: 'A', password: 'short' }))).toEqual({
      error: 'passwordShort',
    });
  });
});
