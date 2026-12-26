import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormEvent } from 'react';
import { submitForm } from '../components/ui.js';

const newForm = () => ({ ariaBusy: null as string | null, reset: vi.fn() });
const submit = (form: ReturnType<typeof newForm>) =>
  ({ preventDefault: vi.fn(), currentTarget: form }) as unknown as FormEvent<HTMLFormElement>;

describe('submitForm', () => {
  beforeEach(() => vi.stubGlobal('FormData', class {}));
  afterEach(() => vi.unstubAllGlobals());

  it('clears the form only after a successful request', async () => {
    const form = newForm();
    await submitForm(() => Promise.resolve(undefined))(submit(form));
    expect(form.reset).not.toHaveBeenCalled();
    await submitForm(() => Promise.resolve(true))(submit(form));
    expect(form.reset).toHaveBeenCalledOnce();
  });

  it('ignores a second submit while the first one is running', async () => {
    const form = newForm();
    let finish: (ok: boolean) => void = () => undefined;
    const action = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const first = submitForm(action)(submit(form));
    await submitForm(action)(submit(form));
    expect(action).toHaveBeenCalledOnce();
    finish(true);
    await first;
    void submitForm(action)(submit(form));
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('accepts a new submit after an error', async () => {
    const form = newForm();
    await expect(submitForm(() => Promise.reject(new Error('x')))(submit(form))).rejects.toThrow('x');
    expect(form.ariaBusy).toBeNull();
  });
});
