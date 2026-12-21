import { inspect } from 'node:util';
import {
  launchpadsResponseSchema,
  launchStatusResponseSchema,
  uploadImageResponseSchema,
  v5QuotesResponseSchema,
} from '@revvy/shared';
import { getAddress } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Revvy } from '../src/client.js';
import { PreparedTxMismatch, RevvyError } from '../src/errors.js';
import { fakeClient, OUT, usdcInput, usdcResponse } from './chain-fake.js';
import {
  API_KEY,
  baseInput,
  CREATOR,
  IMAGE_ID,
  IMAGE_URL,
  launchResponse,
  OTHER_ACCOUNT,
  PARTNER,
  TOKEN,
  TX_HASH,
} from './fixtures.js';
import { apiError, mockApi } from './mock-api.js';

const quoteRows = v5QuotesResponseSchema.parse({
  data: [
    {
      asset: getAddress('0x0000000000000000000000000000000000000000'),
      kind: 'native',
      symbol: 'ETH',
      displaySymbol: 'ETH',
      name: 'Ether',
      decimals: 18,
      priceSource: 'chainlink',
      priceUsd: '3200.00',
      hasPythFeed: false,
      devBuyAvailable: true,
      maxDevBuyWei: '1000000000000000000',
      launches: 0,
    },
  ],
});

const launchpads = launchpadsResponseSchema.parse({
  data: [
    {
      id: 'clanker-v5',
      enabled: true,
      isDefault: true,
      launchMode: 'creator_tx',
      creatorPaysLaunch: true,
      launchFeeWei: '0',
      supply: '100000000000',
      feeAssets: 'quote_only',
      quotes: ['ETH', 'USDC'],
      devBuy: true,
      limits: { nameMax: 32, symbolMax: 12, imageMaxBytes: 2_097_152 },
      disclosures: [],
      programs: ['holder-lottery', 'diamond'],
      yap: false,
      security: false,
      snowball: false,
      composable: true,
      programCapability: { pairs: 'any', heldQuotes: [], flexible: false, factoryV5: false },
    },
  ],
});

const status = (s: string, extra: Record<string, unknown> = {}) =>
  launchStatusResponseSchema.parse({ id: 'lch_test_1', status: s, steps: [], error: null, ...extra });

const live = status('live', {
  steps: [{ step: 'launched', token: TOKEN, txHash: TX_HASH, at: '2026-12-20T00:00:00.000Z' }],
});

const uploaded = uploadImageResponseSchema.parse({
  imageId: IMAGE_ID,
  url: IMAGE_URL,
  sha256: 'a'.repeat(64),
});

function client(routes: Parameters<typeof mockApi>[0], options: ConstructorParameters<typeof Revvy>[0] = {}) {
  const api = mockApi(routes);
  const revvy = new Revvy({ apiKey: API_KEY, fetch: api.fetch, ...options });
  return { api, revvy };
}

describe('the client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("refuses a dev buy price move under 1% or above what the API's 3% minimum leaves", () => {
    const fetch = mockApi({}).fetch;
    for (const devBuyPriceMoveBps of [0, 99, 1.5, 9_701]) {
      expect(
        () => new Revvy({ apiKey: API_KEY, fetch, devBuyPriceMoveBps }),
        String(devBuyPriceMoveBps),
      ).toThrow(
        expect.objectContaining({
          code: 'VALIDATION_FAILED',
          message: expect.stringContaining(
            '`devBuyPriceMoveBps` must be a whole number of bps from 100 to 9700',
          ),
        }),
      );
    }
    for (const devBuyPriceMoveBps of [100, 200, 9_700])
      expect(() => new Revvy({ apiKey: API_KEY, fetch, devBuyPriceMoveBps })).not.toThrow();
  });

  it('needs a well-formed key, from the option or REVVY_API_KEY, and never shows it', () => {
    vi.stubEnv('REVVY_API_KEY', '');
    expect(() => new Revvy({ fetch: mockApi({}).fetch })).toThrow(RevvyError);
    expect(() => new Revvy({ apiKey: 'rvy_live_short', fetch: mockApi({}).fetch })).toThrow(
      /not a Revvy key/,
    );
    vi.stubEnv('REVVY_API_KEY', API_KEY);
    const revvy = new Revvy({ fetch: mockApi({}).fetch });
    expect(inspect(revvy, { showHidden: true, depth: 5 })).not.toContain(API_KEY);
    expect(JSON.stringify(revvy)).not.toContain(API_KEY);
    try {
      new Revvy({ apiKey: `${API_KEY}x`, fetch: mockApi({}).fetch });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(API_KEY);
    }
  });

  it('sends the key as a Bearer token to the API under /v1, and lists the pairs', async () => {
    const { api, revvy } = client(
      { 'GET /quotes/clanker-v5': { body: quoteRows } },
      { baseUrl: 'https://api.revvy.test/' },
    );
    const rows = await revvy.quotes({ q: 'eth', kind: 'native' });
    expect(rows.map((r) => r.symbol)).toEqual(['ETH']);
    const req = api.seen[0];
    expect(req?.url.href).toBe('https://api.revvy.test/v1/quotes/clanker-v5?q=eth&kind=native');
    expect(req?.headers.authorization).toBe(`Bearer ${API_KEY}`);
  });

  it('sends the key over plain http only to this machine', () => {
    const fetch = mockApi({}).fetch;
    for (const baseUrl of [
      'http://api.revvy.test',
      'http://203.0.113.5:3000/v1',
      'http://localhost.revvy.test',
    ]) {
      expect(() => new Revvy({ apiKey: API_KEY, fetch, baseUrl }), baseUrl).toThrow(/https/);
    }
    for (const baseUrl of ['http://localhost:3001', 'http://127.0.0.1:3001/v1', 'http://[::1]:3001']) {
      expect(() => new Revvy({ apiKey: API_KEY, fetch, baseUrl }), baseUrl).not.toThrow();
    }
  });

  it('calls fetch as a plain function, as a runtime’s own fetch requires', async () => {
    const api = mockApi({ 'GET /quotes/clanker-v5': { body: quoteRows } });
    function strictFetch(this: unknown, input: string, init?: RequestInit): Promise<Response> {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return api.fetch(input, init);
    }
    const revvy = new Revvy({ apiKey: API_KEY, fetch: strictFetch as typeof globalThis.fetch });
    await expect(revvy.quotes()).resolves.toHaveLength(1);
  });

  it('lists the programs a Clanker v5 launch may pick', async () => {
    const { revvy } = client({ 'GET /launchpads': { body: launchpads } });
    await expect(revvy.programs()).resolves.toEqual({
      enabled: true,
      presets: ['holder-lottery', 'diamond'],
      yap: false,
      security: false,
      snowball: false,
      composable: true,
      pairs: 'any',
      heldQuotes: [],
    });
  });

  describe('uploadImage', () => {
    it('uploads bytes as the multipart `file` part', async () => {
      const { api, revvy } = client({ 'POST /uploads/token-image': { status: 201, body: uploaded } });
      await expect(revvy.uploadImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).resolves.toEqual(uploaded);
      const file = api.seen[0]?.form?.get('file');
      expect(file).toBeInstanceOf(Blob);
      expect((file as Blob).size).toBe(4);
    });

    it('downloads an image URL without the key, then uploads it', async () => {
      const external = vi.fn(
        async (_url: string, _init?: RequestInit) => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
      );
      const api = mockApi({ 'POST /uploads/token-image': { status: 201, body: uploaded } });
      const fetch = (async (input: string, init?: RequestInit) =>
        input.startsWith('https://img.example')
          ? external(input, init)
          : api.fetch(input, init)) as typeof globalThis.fetch;
      const revvy = new Revvy({ apiKey: API_KEY, fetch });
      await revvy.uploadImage('https://img.example/cat.png');
      expect(external).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(external.mock.calls)).not.toContain(API_KEY);
      expect(api.seen).toHaveLength(1);
    });

    it('stops downloading an image URL past 2 MB even without a Content-Length, and uploads nothing', async () => {
      const chunk = 64 * 1024;
      let pulled = 0;
      let cancelled = false;
      // 8 MB offered in chunks, with no Content-Length header
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (pulled >= 8 * 1024 * 1024) return controller.close();
          pulled += chunk;
          controller.enqueue(new Uint8Array(chunk));
        },
        cancel() {
          cancelled = true;
        },
      });
      const api = mockApi({ 'POST /uploads/token-image': { status: 201, body: uploaded } });
      const fetch = (async (input: string, init?: RequestInit) =>
        input.startsWith('https://img.example')
          ? new Response(body, { status: 200 })
          : api.fetch(input, init)) as typeof globalThis.fetch;
      const revvy = new Revvy({ apiKey: API_KEY, fetch });
      await expect(revvy.uploadImage('https://img.example/huge.png')).rejects.toMatchObject({
        code: 'IMAGE_INVALID',
      });
      expect(pulled).toBeLessThanOrEqual(2 * 1024 * 1024 + 2 * chunk);
      expect(cancelled).toBe(true);
      expect(api.seen).toHaveLength(0);
    });

    it('takes a streamed image URL within 2 MB with its content type', async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([0x89, 0x50]));
          controller.enqueue(new Uint8Array([0x4e, 0x47]));
          controller.close();
        },
      });
      const api = mockApi({ 'POST /uploads/token-image': { status: 201, body: uploaded } });
      const fetch = (async (input: string, init?: RequestInit) =>
        input.startsWith('https://img.example')
          ? new Response(body, { status: 200, headers: { 'content-type': 'image/png' } })
          : api.fetch(input, init)) as typeof globalThis.fetch;
      const revvy = new Revvy({ apiKey: API_KEY, fetch });
      await expect(revvy.uploadImage('https://img.example/cat.png')).resolves.toEqual(uploaded);
      const file = api.seen[0]?.form?.get('file') as Blob;
      expect(file.size).toBe(4);
      expect(file.type).toBe('image/png');
    });

    it('refuses an image above 2 MB or a non-http string before any request', async () => {
      const { api, revvy } = client({});
      await expect(revvy.uploadImage(new Uint8Array(2 * 1024 * 1024 + 1))).rejects.toMatchObject({
        code: 'IMAGE_INVALID',
      });
      await expect(revvy.uploadImage('/home/me/cat.png')).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
      expect(api.seen).toHaveLength(0);
    });

    it('is not sent again after a server error: it could store the image twice', async () => {
      const { api, revvy } = client({
        'POST /uploads/token-image': { status: 503, body: apiError('UPSTREAM_UNAVAILABLE', 'down') },
      });
      await expect(revvy.uploadImage(new Uint8Array([1]))).rejects.toMatchObject({
        code: 'UPSTREAM_UNAVAILABLE',
      });
      expect(api.calls('POST /uploads/token-image')).toBe(1);
    });
  });

  describe('prepare', () => {
    it('posts the input with an Idempotency-Key and returns the launch with its fee summary', async () => {
      const input = baseInput({ config: { treasuryBps: 2_000, treasuryTo: PARTNER } });
      const { api, revvy } = client({
        'POST /uploads/token-image': { status: 201, body: uploaded },
        'POST /launches': { status: 201, body: launchResponse(input) },
      });
      await revvy.uploadImage(new Uint8Array([1]));
      const prepared = await revvy.prepare(input);
      const post = api.seen.find((r) => r.url.pathname === '/v1/launches');
      expect(post?.body).toEqual(input);
      expect(post?.headers['idempotency-key']).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
      expect(prepared.feeSummary.text).toContain('a wallet other than the creator');
      expect(prepared.check.imageUrl).toBe(IMAGE_URL);
      expect(prepared.input).toEqual(input);
    });

    it('refuses locally what the API would refuse, without a request', async () => {
      const { api, revvy } = client({});
      await expect(revvy.prepare(baseInput({ config: { mindBps: 100 } }))).rejects.toMatchObject({
        code: 'MIND_NOT_AVAILABLE',
      });
      await expect(revvy.prepare(baseInput({ config: { treasuryBps: 500 } }))).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
      await expect(revvy.prepare({ ...baseInput(), creator: 'not-an-address' })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
      // starting credits fund a mind, and a key launch has none: any amount is refused, zero included
      for (const startingCreditsWei of ['1000', '0']) {
        await expect(
          revvy.prepare(baseInput({ clankerV5: { quote: 'ETH', startingCreditsWei } })),
        ).rejects.toMatchObject({ code: 'MIND_NOT_AVAILABLE' });
      }
      expect(api.seen).toHaveLength(0);
    });

    it('cancels and refuses a prepared transaction that does not match the input', async () => {
      const input = baseInput();
      const { api, revvy } = client({
        'POST /launches': { status: 201, body: launchResponse(input, { call: { name: 'Something Else' } }) },
        'POST /launches/lch_test_1/cancel': {
          body: { status: 'failed', error: { code: 'CANCELLED', message: 'cancelled' } },
        },
      });
      await expect(revvy.prepare(input, { imageUrl: IMAGE_URL })).rejects.toBeInstanceOf(PreparedTxMismatch);
      expect(api.calls('POST /launches/lch_test_1/cancel')).toBe(1);
    });

    it('checks a dev buy on a non-ETH pair on chain through its public client, and refuses it without one', async () => {
      const input = usdcInput();
      const routes = {
        'POST /launches': { status: 201, body: launchResponse(input, usdcResponse()) },
        'POST /launches/lch_test_1/cancel': {
          body: { status: 'failed', error: { code: 'CANCELLED', message: 'cancelled' } },
        },
      };
      const bare = client(routes);
      const refused = await bare.revvy.prepare(input, { imageUrl: IMAGE_URL }).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(PreparedTxMismatch);
      expect((refused as PreparedTxMismatch).mismatches.map((m) => m.reason)).toEqual(['dev-buy-route']);
      expect(bare.api.calls('POST /launches/lch_test_1/cancel')).toBe(1);

      const chain = fakeClient();
      const checked = client(routes, { publicClient: chain.client });
      await expect(checked.revvy.prepare(input, { imageUrl: IMAGE_URL })).resolves.toMatchObject({
        id: 'lch_test_1',
      });
      expect(chain.reads).toContain('venueOf');

      // the price moved 1.5% since the API's quote: the default move allows it, a 1-point move refuses it
      const moved = { out: (OUT * 10_000n) / 9_850n };
      const loose = client(routes, { publicClient: fakeClient(moved).client });
      await expect(loose.revvy.prepare(input, { imageUrl: IMAGE_URL })).resolves.toMatchObject({
        id: 'lch_test_1',
      });
      const strict = client(routes, { publicClient: fakeClient(moved).client, devBuyPriceMoveBps: 100 });
      await expect(strict.revvy.prepare(input, { imageUrl: IMAGE_URL })).rejects.toBeInstanceOf(
        PreparedTxMismatch,
      );
    });

    it('never prepares again while the last launch for the creator is pending or confirming', async () => {
      const input = baseInput();
      const { api, revvy } = client({
        'POST /launches': { status: 201, body: launchResponse(input) },
        'GET /launches/lch_test_1': [{ body: status('confirming') }, { body: live }],
      });
      await revvy.prepare(input, { imageUrl: IMAGE_URL });
      await expect(revvy.prepare(input, { imageUrl: IMAGE_URL })).rejects.toMatchObject({
        code: 'LAUNCH_IN_PROGRESS',
        details: { launchId: 'lch_test_1', status: 'confirming' },
      });
      expect(api.calls('POST /launches')).toBe(1);
      // once it is live, the creator may launch again
      await revvy.prepare(input, { imageUrl: IMAGE_URL });
      expect(api.calls('POST /launches')).toBe(2);
    });

    it('remembers the open launch the API names, and follows it before preparing again', async () => {
      const input = baseInput();
      const { api, revvy } = client({
        'POST /launches': {
          status: 409,
          body: apiError('LAUNCH_IN_PROGRESS', 'Finish your current launch.', { launchId: 'lch_open' }),
        },
        'GET /launches/lch_open': { body: { ...status('pending_tx'), id: 'lch_open' } },
      });
      await expect(revvy.prepare(input, { imageUrl: IMAGE_URL })).rejects.toMatchObject({
        code: 'LAUNCH_IN_PROGRESS',
      });
      await expect(revvy.prepare(input, { imageUrl: IMAGE_URL })).rejects.toMatchObject({
        code: 'LAUNCH_IN_PROGRESS',
        details: { launchId: 'lch_open' },
      });
      expect(api.calls('POST /launches')).toBe(1);
    });

    it('reads the launchpad’s program pool switches when the launch has programs', async () => {
      const input = baseInput({ programs: { presets: [{ id: 'holder-lottery' }] } });
      const { api, revvy } = client({
        'GET /launchpads': { body: launchpads },
        'POST /launches': { status: 201, body: launchResponse(input) },
      });
      const prepared = await revvy.prepare(input, { imageUrl: IMAGE_URL });
      expect(api.calls('GET /launchpads')).toBe(1);
      expect(prepared.check).toMatchObject({ flexible: false, factoryV5: false, securitySafe: null });
    });
  });

  it('reports the hash, reads the status, cancels and reads a token', async () => {
    const tokenDetail = await import('./token-detail.js');
    const { api, revvy } = client({
      'POST /launches/lch_test_1/submitted': { status: 202, body: { status: 'confirming' } },
      'GET /launches/lch_test_1': { body: live },
      'POST /launches/lch_test_1/cancel': {
        body: { status: 'failed', error: { code: 'CANCELLED', message: 'cancelled' } },
      },
      [`GET /tokens/${TOKEN}`]: { body: tokenDetail.tokenDetail() },
    });
    await expect(revvy.submitted('lch_test_1', TX_HASH)).resolves.toEqual({ status: 'confirming' });
    expect(api.seen[0]?.body).toEqual({ txHash: TX_HASH });
    await expect(revvy.status('lch_test_1')).resolves.toMatchObject({ status: 'live' });
    await expect(revvy.cancel('lch_test_1')).resolves.toMatchObject({ status: 'failed' });
    await expect(revvy.token(TOKEN)).resolves.toMatchObject({ token: TOKEN, symbol: 'DTA' });
    await expect(revvy.submitted('lch_test_1', '0x1234')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('treats a repeated report the API already took as done', async () => {
    const { revvy } = client({
      'POST /launches/lch_test_1/submitted': {
        status: 409,
        body: apiError('INVALID_STATE', 'Launch is not pending.'),
      },
      'GET /launches/lch_test_1': { body: status('confirming') },
    });
    await expect(revvy.submitted('lch_test_1', TX_HASH)).resolves.toEqual({ status: 'confirming' });
  });

  it('keeps a launch whose report was refused open: report the right hash or wait, never prepare it again', async () => {
    const input = baseInput();
    for (const code of ['TX_REVERTED', 'CREATOR_MISMATCH']) {
      const { api, revvy } = client({
        'POST /launches': { status: 201, body: launchResponse(input) },
        'POST /launches/lch_test_1/submitted': {
          status: 422,
          body: apiError(code, 'This transaction did not make this launch.', { launchId: 'lch_test_1' }),
        },
        'GET /launches/lch_test_1': { body: status('pending_tx') },
      });
      await revvy.prepare(input, { imageUrl: IMAGE_URL });
      const refused = await revvy.submitted('lch_test_1', TX_HASH).catch((e: unknown) => e);
      expect(refused).toMatchObject({ code, status: 422 });
      expect((refused as RevvyError).advice).toMatch(/prepare/i);
      expect((refused as RevvyError).advice).not.toMatch(/^Prepare the launch again/);
      expect(api.calls('POST /launches/lch_test_1/submitted')).toBe(1);
      await expect(revvy.prepare(input, { imageUrl: IMAGE_URL })).rejects.toMatchObject({
        code: 'LAUNCH_IN_PROGRESS',
      });
      expect(api.calls('POST /launches')).toBe(1);
    }
  });

  it('retries a report while another report of the launch is being checked', async () => {
    const { api, revvy } = client({
      'POST /launches/lch_test_1/submitted': [
        {
          status: 409,
          body: apiError('INVALID_STATE', 'Another report of this launch is being checked.', {
            launchId: 'lch_test_1',
            retryAfterSeconds: 1,
          }),
        },
        { status: 202, body: { status: 'confirming' } },
      ],
    });
    await expect(revvy.submitted('lch_test_1', TX_HASH)).resolves.toEqual({ status: 'confirming' });
    expect(api.calls('POST /launches/lch_test_1/submitted')).toBe(2);
  });

  describe('wait', () => {
    beforeEach(() => vi.useFakeTimers());

    it('polls as Retry-After asks until the launch is live', async () => {
      const { api, revvy } = client({
        'GET /launches/lch_test_1': [
          { body: status('pending_tx'), headers: { 'retry-after': '3' } },
          { body: status('confirming'), headers: { 'retry-after': '3' } },
          { body: live },
        ],
      });
      const done = revvy.wait('lch_test_1');
      await vi.advanceTimersByTimeAsync(2_999);
      expect(api.calls('GET /launches/lch_test_1')).toBe(1);
      await vi.advanceTimersByTimeAsync(3_001);
      await expect(done).resolves.toMatchObject({ status: 'live', steps: [{ token: TOKEN }] });
      expect(api.calls('GET /launches/lch_test_1')).toBe(3);
    });

    it('returns pending after its timeout instead of throwing', async () => {
      const { revvy } = client({ 'GET /launches/lch_test_1': { body: status('confirming') } });
      const done = revvy.wait('lch_test_1', { timeoutMs: 10_000 });
      await vi.advanceTimersByTimeAsync(11_000);
      await expect(done).resolves.toEqual({ id: 'lch_test_1', status: 'pending', lastStatus: 'confirming' });
    });

    it('waits 10 minutes by default', async () => {
      const { api, revvy } = client({ 'GET /launches/lch_test_1': { body: status('pending_tx') } });
      const done = revvy.wait('lch_test_1');
      await vi.advanceTimersByTimeAsync(9 * 60_000);
      let settled = false;
      void done.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(61_000);
      await expect(done).resolves.toMatchObject({ status: 'pending' });
      expect(api.calls('GET /launches/lch_test_1')).toBeGreaterThan(100);
    });
  });
});

describe('errors and retries', () => {
  afterEach(() => vi.useRealTimers());

  it('maps the API envelope to a RevvyError with its code, request id, wait and advice', async () => {
    const { revvy } = client({
      'POST /launches': {
        status: 429,
        headers: { 'retry-after': '7200' },
        body: apiError('LAUNCH_QUOTA', 'Daily launches used.', { scope: 'key', retryAfterSeconds: 7200 }),
      },
    });
    const err = await revvy.prepare(baseInput(), { imageUrl: IMAGE_URL }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RevvyError);
    expect(err).toMatchObject({
      code: 'LAUNCH_QUOTA',
      status: 429,
      requestId: 'req_api_1',
      retryAfterSeconds: 7200,
      details: { scope: 'key' },
    });
    expect((err as RevvyError).advice).toMatch(/UTC day/);
  });

  it('gives the SDK’s own advice for its own codes', async () => {
    const { revvy } = client({});
    const err = await revvy.prepare(baseInput(), { imageUrl: IMAGE_URL }).catch((e: unknown) => e);
    expect((err as RevvyError).code).toBe('NOT_FOUND');
    expect((err as RevvyError).advice).toMatch(/requestId/);
  });

  it('retries a 5xx, a short 429 and a still-processing 409 with the same Idempotency-Key', async () => {
    vi.useFakeTimers();
    const input = baseInput();
    const { api, revvy } = client({
      'POST /launches': [
        { status: 503, body: apiError('UPSTREAM_UNAVAILABLE', 'try again') },
        {
          status: 429,
          headers: { 'retry-after': '1' },
          body: apiError('RATE_LIMITED', 'slow down', { retryAfterSeconds: 1 }),
        },
        {
          status: 409,
          body: apiError('INVALID_STATE', 'The original request is still processing.', {
            retryAfterMs: 280_000,
          }),
        },
        {
          status: 409,
          body: apiError('INVALID_STATE', 'The original request is still processing.', {
            retryAfterSeconds: 2,
          }),
        },
        { status: 201, body: launchResponse(input) },
      ],
    });
    const done = revvy.prepare(input, { imageUrl: IMAGE_URL });
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(done).resolves.toMatchObject({ id: 'lch_test_1' });
    const keys = api.seen
      .filter((r) => r.url.pathname === '/v1/launches')
      .map((r) => r.headers['idempotency-key']);
    expect(keys).toHaveLength(5);
    expect(new Set(keys).size).toBe(1);
  });

  it('does not sit out a long wait: the refusal comes back with retryAfterSeconds', async () => {
    const { api, revvy } = client({
      'POST /launches': {
        status: 429,
        headers: { 'retry-after': '3600' },
        body: apiError('RATE_LIMITED', 'Launch limit reached: 2 launches per wallet per 24 hours.', {
          retryAfterSeconds: 3600,
        }),
      },
    });
    await expect(revvy.prepare(baseInput(), { imageUrl: IMAGE_URL })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 3600,
    });
    expect(api.calls('POST /launches')).toBe(1);
  });

  it('gives up after its retries', async () => {
    vi.useFakeTimers();
    const { api, revvy } = client(
      { 'GET /quotes/clanker-v5': { status: 500, body: apiError('INTERNAL', 'boom') } },
      { retries: 2 },
    );
    const done = revvy.quotes().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(done).resolves.toMatchObject({ code: 'INTERNAL', status: 500 });
    expect(api.calls('GET /quotes/clanker-v5')).toBe(3);
  });

  it('retries a network failure of an idempotent request', async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetch = (async () => {
      n++;
      if (n === 1) throw new TypeError('fetch failed');
      return new Response(JSON.stringify(quoteRows), { status: 200 });
    }) as typeof globalThis.fetch;
    const revvy = new Revvy({ apiKey: API_KEY, fetch });
    const done = revvy.quotes();
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(done).resolves.toHaveLength(1);
  });

  it('refuses an answer that is not the contract', async () => {
    const { revvy } = client({ 'GET /quotes/clanker-v5': { body: { data: [{ asset: 'x' }] } } });
    await expect(revvy.quotes()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('never puts the key into an error, even when the server or the network echoes it', async () => {
    const echo = mockApi({
      'GET /launches/lch_test_1': {
        status: 401,
        body: apiError('API_KEY_INVALID', `Unknown key ${API_KEY}`, {
          key: API_KEY,
          nested: { k: `Bearer ${API_KEY}` },
        }),
      },
    });
    const failing = (async () => {
      throw new Error(`connect ECONNREFUSED while sending Authorization: Bearer ${API_KEY}`);
    }) as typeof globalThis.fetch;
    const errors: unknown[] = [];
    errors.push(
      await new Revvy({ apiKey: API_KEY, fetch: echo.fetch }).status('lch_test_1').catch((e: unknown) => e),
    );
    errors.push(
      await new Revvy({ apiKey: API_KEY, fetch: failing, retries: 0 })
        .status('lch_test_1')
        .catch((e: unknown) => e),
    );
    for (const err of errors) {
      expect(err).toBeInstanceOf(RevvyError);
      const e = err as RevvyError;
      for (const text of [
        e.message,
        e.stack ?? '',
        String(e),
        JSON.stringify(e),
        inspect(e, { depth: 8 }),
        JSON.stringify(e.details ?? {}),
      ]) {
        expect(text).not.toContain(API_KEY);
      }
    }
    expect((errors[0] as RevvyError).code).toBe('API_KEY_INVALID');
    expect((errors[1] as RevvyError).code).toBe('NETWORK');
  });

  it('refuses a wallet that is not the creator before it opens, and cancels the launch', async () => {
    const { createWalletClient, custom } = await import('viem');
    const { base } = await import('viem/chains');
    const request = vi.fn(async () => null);
    const wallet = createWalletClient({
      account: OTHER_ACCOUNT,
      chain: base,
      transport: custom({ request }),
    });
    const input = baseInput();
    const { api, revvy } = client({
      'POST /launches': { status: 201, body: launchResponse(input) },
      'POST /launches/lch_test_1/cancel': {
        body: { status: 'failed', error: { code: 'CANCELLED', message: 'cancelled' } },
      },
    });
    const prepared = await revvy.prepare(input, { imageUrl: IMAGE_URL });
    const err = await revvy.send(prepared, wallet).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PreparedTxMismatch);
    expect((err as PreparedTxMismatch).mismatches.map((m) => m.reason)).toEqual(['account']);
    expect(request).not.toHaveBeenCalled();
    expect(api.calls('POST /launches/lch_test_1/cancel')).toBe(1);
    expect(CREATOR).not.toBe(OTHER_ACCOUNT.address);
  });
});
