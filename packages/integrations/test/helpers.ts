import type { FetchLike } from '../src/core/http.js';

export interface RecordedCall {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export type Responder = (call: RecordedCall) => { status?: number; body?: unknown; headers?: Record<string, string>; bytes?: Uint8Array };

/** Fake fetch that records calls and answers via a responder. Never touches the network. */
export function fakeFetch(responder: Responder): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (input, init) => {
    const call: RecordedCall = {
      url: new URL(input),
      method: init?.method ?? 'GET',
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    const answer = responder(call);
    const payload = answer.bytes ?? (answer.body === undefined ? '' : typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
    return new Response(payload as BodyInit, { status: answer.status ?? 200, headers: answer.headers ?? {} });
  };
  return { fetch, calls };
}

export const noSleep = async (): Promise<void> => undefined;

export const silent = { info: () => undefined, warn: () => undefined };
