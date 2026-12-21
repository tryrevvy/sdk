/** One request the SDK made. */
export interface Seen {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
  form: FormData | null;
}

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type Handler = (req: Seen, n: number) => Reply | Promise<Reply>;

/**
 * A fetch that answers like the Revvy API: routes keyed `METHOD /path` (under `/v1`), each called with the request and how
 * many times that route was hit before. Unknown routes answer the API's 404 envelope. Every request is recorded.
 */
export function mockApi(routes: Record<string, Handler | Reply | Reply[]>) {
  const seen: Seen[] = [];
  const hits = new Map<string, number>();
  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const form = init.body instanceof FormData ? init.body : null;
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
    const req: Seen = { method, url, headers, body, form };
    seen.push(req);
    const key = `${method} ${url.pathname.replace(/^\/v1/, '')}`;
    const n = hits.get(key) ?? 0;
    hits.set(key, n + 1);
    const route = routes[key];
    let reply: Reply;
    if (route === undefined) {
      reply = { status: 404, body: apiError('NOT_FOUND', `No route ${key}.`) };
    } else if (typeof route === 'function') {
      reply = await route(req, n);
    } else if (Array.isArray(route)) {
      reply = route[Math.min(n, route.length - 1)] as Reply;
    } else {
      reply = route;
    }
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json', 'x-request-id': `req_${seen.length}`, ...reply.headers },
    });
  };
  return { fetch: fetch as typeof globalThis.fetch, seen, calls: (key: string) => hits.get(key) ?? 0 };
}

/** The API's error envelope. */
export function apiError(code: string, message: string, details?: Record<string, unknown>) {
  return { error: { code, message, ...(details ? { details } : {}), requestId: 'req_api_1' } };
}
