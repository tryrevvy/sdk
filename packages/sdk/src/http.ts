import { RevvyError, type RevvyErrorCode, redactKeys } from './errors.js';

/** How a request may be repeated after a failure. */
export type RetryMode =
  /** reading, or a write the API deduplicates (an `Idempotency-Key`, a reported hash): retried on 429, 5xx and network errors */
  | 'idempotent'
  /** a write that could happen twice: retried only when the API refused it before doing anything (429) */
  | 'once';

export interface HttpOptions {
  apiKey: string;
  baseUrl: string;
  fetch: typeof fetch;
  /** retries after the first attempt */
  retries: number;
  /** a wait longer than this (a `Retry-After` of an hour) is not waited out: the error is thrown with `retryAfterSeconds` */
  maxRetryDelayMs: number;
}

export interface HttpRequest<T> {
  method: 'GET' | 'POST';
  path: string;
  query?: Record<string, string | undefined>;
  json?: unknown;
  form?: FormData;
  idempotencyKey?: string;
  retry: RetryMode;
  /** reads the answer body; throws when it is not the expected shape */
  parse: (body: unknown) => T;
}

export interface HttpResponse<T> {
  data: T;
  status: number;
  requestId: string | null;
  /** the answer's `Retry-After` in seconds, when it carries one (polling hints) */
  retryAfterSeconds: number | null;
}

const BASE_DELAY_MS = 500;
/** How often, and how many times, a request the API is still processing is asked again (about a minute in all). */
const IN_FLIGHT_POLL_MS = 2000;
const IN_FLIGHT_POLLS = 30;

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** `Retry-After` as seconds: a number of seconds or an HTTP date; `null` when absent or unreadable. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (value === null || value.trim() === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

/** The wait a refusal names: `Retry-After`, or `details.retryAfterSeconds` / `details.retryAfterMs` of the error body. */
function retryAfterOf(header: number | null, details: Record<string, unknown> | undefined): number | null {
  if (header !== null) return header;
  const s = details?.retryAfterSeconds;
  if (typeof s === 'number' && Number.isFinite(s) && s >= 0) return s;
  const ms = details?.retryAfterMs;
  if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) return Math.ceil(ms / 1000);
  return null;
}

/** Whether a refused request may be sent again unchanged. */
function retryable(err: RevvyError, mode: RetryMode): boolean {
  // a short rate limit; a used-up daily quota or the creator's 24 h cap carry a wait too long to sit out
  if (err.status === 429) return err.code === 'RATE_LIMITED';
  return mode === 'idempotent' && err.status !== null && err.status >= 500;
}

/**
 * The API is still working on the first request with this `Idempotency-Key` (a retry after a dropped connection): asking
 * again with the same key gets that request's answer once it is done, never a second launch.
 */
function stillProcessing(err: RevvyError, req: HttpRequest<unknown>): boolean {
  return (
    req.idempotencyKey !== undefined &&
    err.status === 409 &&
    err.code === 'INVALID_STATE' &&
    err.retryAfterSeconds !== null
  );
}

function backoffMs(attempt: number): number {
  const exp = BASE_DELAY_MS * 2 ** attempt;
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}

function errorBody(body: unknown): {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  requestId?: unknown;
} {
  if (body && typeof body === 'object' && 'error' in body) {
    const error = (body as { error: unknown }).error;
    if (error && typeof error === 'object') return error as Record<string, unknown>;
  }
  return {};
}

const FALLBACK_CODE: Record<number, RevvyErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'API_KEY_INVALID',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'INVALID_STATE',
  429: 'RATE_LIMITED',
};

/**
 * Calls the API with the key as a Bearer token. Refusals become `RevvyError`s; short rate limits, server errors and
 * network failures are retried with backoff (and the same `Idempotency-Key`) where the request allows it. The key is held
 * in a private field and never put into an error.
 */
export class Http {
  readonly #apiKey: string;
  readonly #options: Omit<HttpOptions, 'apiKey'>;

  constructor(options: HttpOptions) {
    const { apiKey, ...rest } = options;
    this.#apiKey = apiKey;
    this.#options = rest;
  }

  async request<T>(req: HttpRequest<T>): Promise<HttpResponse<T>> {
    const { retries, maxRetryDelayMs } = this.#options;
    let inFlightPolls = 0;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.#send(req);
      } catch (e) {
        const err = new RevvyError({
          code: 'NETWORK',
          message: `Could not reach the Revvy API (${e instanceof Error ? e.message : 'unknown error'}).`,
        });
        if (req.retry === 'idempotent' && attempt < retries) {
          await sleep(Math.min(backoffMs(attempt), maxRetryDelayMs));
          continue;
        }
        throw err;
      }
      const requestId = res.headers.get('x-request-id');
      const headerRetry = parseRetryAfter(res.headers.get('retry-after'));
      const body = await readJson(res);
      if (res.ok) {
        let data: T;
        try {
          data = req.parse(body);
        } catch (e) {
          throw new RevvyError({
            code: 'INVALID_RESPONSE',
            message: `Unexpected answer from ${req.method} ${req.path}: ${e instanceof Error ? e.message : 'unreadable'}`,
            status: res.status,
            requestId,
          });
        }
        return { data, status: res.status, requestId, retryAfterSeconds: headerRetry };
      }
      const err = toError(res.status, body, requestId, headerRetry);
      if (stillProcessing(err, req) && inFlightPolls < IN_FLIGHT_POLLS) {
        inFlightPolls++;
        attempt--;
        await sleep(Math.min((err.retryAfterSeconds ?? 0) * 1000 || IN_FLIGHT_POLL_MS, IN_FLIGHT_POLL_MS));
        continue;
      }
      if (attempt < retries && retryable(err, req.retry)) {
        const wait = err.retryAfterSeconds !== null ? err.retryAfterSeconds * 1000 : backoffMs(attempt);
        if (wait <= maxRetryDelayMs) {
          await sleep(wait);
          continue;
        }
      }
      throw err;
    }
  }

  #send(req: HttpRequest<unknown>): Promise<Response> {
    const url = new URL(`${this.#options.baseUrl}${req.path}`);
    for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
    const headers: Record<string, string> = {
      accept: 'application/json',
      authorization: `Bearer ${this.#apiKey}`,
    };
    if (req.idempotencyKey !== undefined) headers['idempotency-key'] = req.idempotencyKey;
    let body: string | FormData | undefined;
    if (req.form !== undefined) body = req.form;
    else if (req.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(req.json);
    }
    return this.#options.fetch(url.toString(), {
      method: req.method,
      headers,
      ...(body !== undefined ? { body } : {}),
    });
  }
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (text === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function toError(
  status: number,
  body: unknown,
  requestId: string | null,
  headerRetry: number | null,
): RevvyError {
  const e = errorBody(body);
  const details =
    e.details && typeof e.details === 'object' ? (e.details as Record<string, unknown>) : undefined;
  const code =
    typeof e.code === 'string'
      ? (e.code as RevvyErrorCode)
      : (FALLBACK_CODE[status] ?? (status >= 500 ? 'INTERNAL' : 'VALIDATION_FAILED'));
  return new RevvyError({
    code,
    message: typeof e.message === 'string' ? redactKeys(e.message) : `The Revvy API answered HTTP ${status}.`,
    status,
    requestId: typeof e.requestId === 'string' ? e.requestId : requestId,
    retryAfterSeconds: retryAfterOf(headerRetry, details),
    ...(details ? { details } : {}),
  });
}
