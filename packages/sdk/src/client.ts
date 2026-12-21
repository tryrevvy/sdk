import {
  apiKeyFormatError,
  CLANKER_LIMITS,
  cancelLaunchResponseSchema,
  keyLaunchResponseSchema,
  launchpadsResponseSchema,
  launchStatusResponseSchema,
  launchSubmittedResponseSchema,
  tokenDetailResponseSchema,
  uploadImageResponseSchema,
  v5QuotesResponseSchema,
} from '@revvy/shared';
import { isAddress, isHash } from 'viem';
import { checkLaunchInput, DEFAULT_MEDIA_URL, type DeploymentRecord, MAX_LAUNCH_FEE_WEI } from './check.js';
import { PreparedTxMismatch, RevvyError } from './errors.js';
import type {
  CancelLaunchResponse,
  KeyLaunchResponse,
  LaunchInput,
  Launchpad,
  LaunchStatusResponse,
  LaunchSubmittedResponse,
  Quote,
  QuotesQuery,
  TokenDetail,
  UploadImageResponse,
} from './generated/contract.js';
import { Http, sleep } from './http.js';
import { assertPreparedLaunchOnChain, type DevBuyRouteClient, devBuyPriceMoveError } from './route-check.js';
import { isUserRejection, type LaunchWallet, type SendOptions, sendLaunchTransaction } from './send.js';
import type {
  CheckContext,
  LaunchPrograms,
  LaunchResult,
  PreparedLaunch,
  SentLaunch,
  SettledLaunch,
  WaitResult,
} from './types.js';

/** The Revvy API. */
export const DEFAULT_BASE_URL = 'https://api.revvypad.fun/v1';

export interface RevvyOptions {
  /** A Launch API key (`rvy_live_…`). Read from `REVVY_API_KEY` when left out. Keep it on a server: never ship it to a browser. */
  apiKey?: string;
  /** The API origin; `/v1` is added when missing. Default `https://api.revvypad.fun/v1`. */
  baseUrl?: string;
  /** The fetch to call the API with; the global one by default. */
  fetch?: typeof fetch;
  /** The origin token images must be served from for the local check; Revvy's CDN by default. */
  mediaUrl?: string;
  /** Retries after the first attempt of a request that failed for a passing reason (default 3). */
  retries?: number;
  /** The longest wait between retries; a refusal asking for longer is thrown with `retryAfterSeconds` (ms, default 30 s). */
  maxRetryDelayMs?: number;
  /**
   * The deployment record the local check trusts instead of the one bundled with this SDK: only for a canary or a fork
   * stack you deployed yourself. Never build it from an API answer.
   */
  deployments?: DeploymentRecord;
  /**
   * A Base public client (viem). A dev buy on a pair other than ETH goes through outside pools the API chose: the local
   * check reads Revvy's venue registry and simulates the launch through this client before it signs, and refuses such a
   * dev buy without one. Launches on ETH, or without a dev buy, read nothing.
   */
  publicClient?: DevBuyRouteClient;
  /**
   * How far the price may move against a dev buy on a non-ETH pair between the API's quote and the on-chain check, in
   * bps. The API always sets the dev buy's minimum 3% below its own quote, and you cannot change that; this is the extra
   * room on top, so the minimum may sit up to 3% plus this below what the launch buys on chain now. From 100 to 9700;
   * 200 (a 5% bound) when not given. A value outside that range throws `VALIDATION_FAILED`.
   */
  devBuyPriceMoveBps?: number;
}

export interface PrepareOptions {
  /** Sent as `Idempotency-Key` and reused on every retry; a random one by default. */
  idempotencyKey?: string;
  /**
   * The most the launch transaction may carry, in wei. Default: the dev buy and starting credits asked for plus the largest
   * launch fee the vault accepts (0.001 ETH).
   */
  maxSpendWei?: bigint | string;
  /** The public URL of `token.imageId`, when the image was not uploaded with this client. */
  imageUrl?: string;
}

export interface WaitOptions {
  /** How long to follow the launch before returning `{ status: 'pending' }` (ms, default 10 minutes). */
  timeoutMs?: number;
}

export type ImageSource = Blob | Uint8Array | ArrayBuffer | URL | string;

export interface UploadOptions {
  /** The file name sent with the image (`image` by default). */
  filename?: string;
}

const DEFAULT_WAIT_MS = 10 * 60_000;
const DEFAULT_POLL_SECONDS = 3;
const LAUNCHPAD_TTL_MS = 60_000;
const OPEN_STATUSES = new Set(['pending_tx', 'confirming']);
/** A report refused because another report of the launch is being checked is sent again this many times. */
const REPORT_BUSY_RETRIES = 4;
const REPORT_BUSY_BASE_MS = 500;

function readEnvKey(): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.REVVY_API_KEY;
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

function normalizeBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RevvyError({
      code: 'VALIDATION_FAILED',
      message: '`baseUrl` must be an absolute http(s) URL.',
    });
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new RevvyError({
      code: 'VALIDATION_FAILED',
      message: '`baseUrl` must be an absolute http(s) URL.',
    });
  }
  // the key travels in every request: in clear text only to this machine (a local stack)
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new RevvyError({
      code: 'VALIDATION_FAILED',
      message: '`baseUrl` must use https; plain http is accepted only for localhost and 127.0.0.1.',
    });
  }
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path.endsWith('/v1') ? path : `${path}/v1`}`;
}

function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}

function asSettled(s: LaunchStatusResponse): SettledLaunch | null {
  return OPEN_STATUSES.has(s.status) ? null : (s as SettledLaunch);
}

/**
 * The Revvy SDK. Prepares a Clanker v5 launch with an API key, checks the prepared transaction locally, sends it from the
 * creator's own wallet with Revvy's attribution, reports it and follows it until the token is live.
 *
 * ```ts
 * const revvy = new Revvy({ apiKey: process.env.REVVY_API_KEY });
 * const { imageId } = await revvy.uploadImage(bytes);
 * const { result } = await revvy.launch({ token: { name: 'Dev Test A', symbol: 'DTA', imageId } }, walletClient);
 * ```
 */
export class Revvy {
  readonly #http: Http;
  readonly #fetch: typeof fetch;
  readonly #mediaUrl: string;
  readonly #deployments: DeploymentRecord | undefined;
  readonly #publicClient: DevBuyRouteClient | undefined;
  readonly #devBuyPriceMoveBps: number | undefined;
  readonly #maxRetryDelayMs: number;
  /** image id → public URL of the images this client uploaded */
  readonly #images = new Map<string, string>();
  /** creator (lowercase) → the launch this client prepared for it that may still be pending or confirming */
  readonly #open = new Map<string, string>();
  #launchpad: { at: number; value: Launchpad } | null = null;

  constructor(options: RevvyOptions = {}) {
    const apiKey = options.apiKey ?? readEnvKey();
    if (!apiKey) {
      throw new RevvyError({
        code: 'API_KEY_INVALID',
        message: 'No API key: pass `apiKey` or set REVVY_API_KEY.',
      });
    }
    const formatError = apiKeyFormatError(apiKey);
    if (formatError !== null) {
      throw new RevvyError({
        code: 'API_KEY_INVALID',
        message: `The API key is not a Revvy key (${formatError} check failed). Copy the whole key from the Developers page.`,
      });
    }
    const given = options.fetch ?? globalThis.fetch;
    if (typeof given !== 'function') {
      throw new RevvyError({ code: 'VALIDATION_FAILED', message: 'No fetch available: pass `fetch`.' });
    }
    // called as a plain function: a runtime's own fetch refuses to run as a method of another object
    const fetchImpl: typeof fetch = (input, init) => given(input, init);
    this.#fetch = fetchImpl;
    this.#mediaUrl = options.mediaUrl ?? DEFAULT_MEDIA_URL;
    this.#deployments = options.deployments;
    this.#publicClient = options.publicClient;
    if (options.devBuyPriceMoveBps !== undefined) {
      const invalid = devBuyPriceMoveError(options.devBuyPriceMoveBps);
      if (invalid !== null) throw new RevvyError({ code: 'VALIDATION_FAILED', message: invalid });
    }
    this.#devBuyPriceMoveBps = options.devBuyPriceMoveBps;
    this.#maxRetryDelayMs = Math.max(0, options.maxRetryDelayMs ?? 30_000);
    this.#http = new Http({
      apiKey,
      baseUrl: normalizeBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL),
      fetch: fetchImpl,
      retries: Math.max(0, options.retries ?? 3),
      maxRetryDelayMs: this.#maxRetryDelayMs,
    });
  }

  /** The pairs a Clanker v5 launch can use right now, optionally filtered by text or kind. */
  async quotes(query: QuotesQuery = {}): Promise<Quote[]> {
    const res = await this.#http.request({
      method: 'GET',
      path: '/quotes/clanker-v5',
      query: { q: query.q, kind: query.kind },
      retry: 'idempotent',
      parse: (b) => v5QuotesResponseSchema.parse(b).data,
    });
    return res.data;
  }

  /** The reward programs a Clanker v5 launch may pick right now. */
  async programs(): Promise<LaunchPrograms> {
    const lp = await this.#clankerV5Launchpad(true);
    return {
      enabled: lp.enabled,
      ...(lp.unavailableReason !== undefined ? { unavailableReason: lp.unavailableReason } : {}),
      presets: lp.programs,
      yap: lp.yap,
      security: lp.security,
      snowball: lp.snowball,
      composable: lp.composable,
      pairs: lp.programCapability.pairs,
      heldQuotes: lp.programCapability.heldQuotes,
    };
  }

  /**
   * Uploads a token image (PNG, JPG, WebP or GIF, up to 2 MB) from a Blob, bytes, or an http(s) URL the SDK downloads
   * first (without the API key). Returns the `imageId` a launch names; this client remembers its URL for the local check.
   */
  async uploadImage(source: ImageSource, options: UploadOptions = {}): Promise<UploadImageResponse> {
    const blob = await this.#imageBlob(source);
    const max = CLANKER_LIMITS.imageMaxBytes;
    if (blob.size === 0 || blob.size > max) {
      throw new RevvyError({
        code: 'IMAGE_INVALID',
        message: blob.size === 0 ? 'The image is empty.' : 'The image is larger than 2 MB.',
      });
    }
    const form = new FormData();
    form.append('file', blob, options.filename ?? 'image');
    const res = await this.#http.request({
      method: 'POST',
      path: '/uploads/token-image',
      form,
      retry: 'once',
      parse: (b) => uploadImageResponseSchema.parse(b),
    });
    this.#images.set(res.data.imageId, res.data.url);
    return res.data;
  }

  /**
   * Prepares a launch for `input.creator`, the wallet that will sign it and own the token, and checks the prepared
   * transaction locally (everything but the signing account, which `send` adds). Refuses to prepare while a launch this
   * client prepared for the same creator may still be pending or confirming. `feeSummary` says who receives the token's
   * fees: show it to the creator before they sign.
   */
  async prepare(input: LaunchInput, options: PrepareOptions = {}): Promise<PreparedLaunch> {
    const checked = checkLaunchInput(input);
    if (!checked.ok) throw checked.error;
    const { body } = checked;
    const creator = body.creator.toLowerCase();
    await this.#assertNoOpenLaunch(creator);

    const imageUrl = options.imageUrl ?? this.#images.get(body.token.imageId) ?? null;
    const capability = body.programs ? await this.#clankerV5Launchpad(false) : null;
    const devBuy = BigInt(body.clankerV5.devBuyWei ?? '0');
    const credits = BigInt(body.clankerV5.startingCreditsWei ?? '0');
    const maxSpendWei = options.maxSpendWei ?? devBuy + credits + MAX_LAUNCH_FEE_WEI;
    if (!/^\d+$/.test(String(maxSpendWei))) {
      throw new RevvyError({
        code: 'VALIDATION_FAILED',
        message: '`maxSpendWei` must be a whole number of wei.',
      });
    }
    const check: CheckContext = {
      imageUrl,
      maxSpendWei: String(maxSpendWei),
      mediaUrl: this.#mediaUrl,
      flexible: capability?.programCapability.flexible ?? false,
      factoryV5: capability?.programCapability.factoryV5 ?? false,
      securitySafe: capability?.securitySafe ?? null,
      snowballFactory: capability?.snowballFactory ?? null,
    };

    let response: KeyLaunchResponse;
    try {
      const res = await this.#http.request({
        method: 'POST',
        path: '/launches',
        json: input,
        idempotencyKey: options.idempotencyKey ?? newIdempotencyKey(),
        retry: 'idempotent',
        parse: (b) => keyLaunchResponseSchema.parse(b),
      });
      response = res.data;
    } catch (e) {
      // the API holds an open launch for this creator: remember it, so the next prepare follows it first
      const openId =
        e instanceof RevvyError && e.code === 'LAUNCH_IN_PROGRESS' ? e.details?.launchId : undefined;
      if (typeof openId === 'string') this.#open.set(creator, openId);
      throw e;
    }
    this.#open.set(creator, response.id);
    const prepared: PreparedLaunch = { ...response, input, check };
    await this.#holdOrCancel(prepared);
    return prepared;
  }

  /**
   * Checks the prepared launch against the wallet's account and sends it (see `checkPreparedLaunch` and the attribution
   * paths in the README). A refused check or a refused signature cancels the launch; nothing was sent.
   */
  async send(prepared: PreparedLaunch, wallet: LaunchWallet, options: SendOptions = {}): Promise<SentLaunch> {
    const account = wallet.account;
    if (!account) {
      throw new RevvyError({
        code: 'WALLET_UNSUPPORTED',
        message: 'The wallet client has no account: create it with the creator wallet as `account`.',
      });
    }
    await this.#holdOrCancel(prepared, account.address);
    try {
      const { hash, via } = await sendLaunchTransaction(prepared, wallet, account, options);
      return { id: prepared.id, hash, via };
    } catch (e) {
      if (e instanceof RevvyError) throw e;
      if (isUserRejection(e)) {
        await this.#cancelQuietly(prepared.id, prepared.input.creator);
        throw new RevvyError({
          code: 'TX_REJECTED',
          message: 'The wallet refused to sign the launch.',
          cause: e,
        });
      }
      // the transaction may have been broadcast: the launch stays followed, so it is never prepared a second time
      throw new RevvyError({
        code: 'SEND_FAILED',
        message: `The wallet failed to send the launch: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown error'}`,
        details: { launchId: prepared.id },
        cause: e,
      });
    }
  }

  /** Reports the launch transaction hash, so Revvy follows the launch from that transaction. Safe to call again. */
  async submitted(id: string, hash: string): Promise<LaunchSubmittedResponse> {
    if (!isHash(hash)) {
      throw new RevvyError({
        code: 'VALIDATION_FAILED',
        message: '`hash` must be a transaction hash (0x and 64 hex characters).',
      });
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await this.#http.request({
          method: 'POST',
          path: `/launches/${encodeURIComponent(id)}/submitted`,
          json: { txHash: hash },
          retry: 'idempotent',
          parse: (b) => launchSubmittedResponseSchema.parse(b),
        });
        return res.data;
      } catch (e) {
        if (!(e instanceof RevvyError) || e.code !== 'INVALID_STATE') throw e;
        // another report of this launch is being checked: ask again once it is done, with a growing wait
        if (e.retryAfterSeconds !== null && attempt < REPORT_BUSY_RETRIES) {
          const wait = Math.max(e.retryAfterSeconds * 1000, REPORT_BUSY_BASE_MS * 2 ** attempt);
          if (wait <= this.#maxRetryDelayMs) {
            await sleep(wait);
            continue;
          }
        }
        // a retry of a report the API already took finds the launch confirming (or live) instead of pending
        const now = await this.status(id);
        if (now.status === 'confirming' || now.status === 'live') return { status: 'confirming' };
        throw e;
      }
    }
  }

  /** The launch's status: `live` carries the token in `steps`. */
  async status(id: string): Promise<LaunchStatusResponse> {
    return (await this.#status(id)).data;
  }

  /**
   * Follows the launch until it is live, failed or expired, polling as the API's `Retry-After` asks. When `timeoutMs`
   * (default 10 minutes) runs out first it returns `{ status: 'pending' }` instead of throwing: the launch may still go
   * live, so never prepare it again; call `wait` again.
   */
  async wait(id: string, options: WaitOptions = {}): Promise<WaitResult> {
    const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_WAIT_MS);
    for (;;) {
      const res = await this.#status(id);
      const settled = asSettled(res.data);
      if (settled) {
        this.#forget(id);
        return settled;
      }
      const left = deadline - Date.now();
      if (left <= 0)
        return { id, status: 'pending', lastStatus: res.data.status as 'pending_tx' | 'confirming' };
      await sleep(Math.min((res.retryAfterSeconds ?? DEFAULT_POLL_SECONDS) * 1000, left));
    }
  }

  /** Cancels a launch nothing was sent for, freeing the creator for a new one. */
  async cancel(id: string): Promise<CancelLaunchResponse> {
    const res = await this.#http.request({
      method: 'POST',
      path: `/launches/${encodeURIComponent(id)}/cancel`,
      retry: 'idempotent',
      parse: (b) => cancelLaunchResponseSchema.parse(b),
    });
    this.#forget(id);
    return res.data;
  }

  /** A launched token's details (name, split, programs, links). */
  async token(address: string): Promise<TokenDetail> {
    if (!isAddress(address)) {
      throw new RevvyError({ code: 'VALIDATION_FAILED', message: '`address` must be a token address.' });
    }
    const res = await this.#http.request({
      method: 'GET',
      path: `/tokens/${address}`,
      retry: 'idempotent',
      parse: (b) => tokenDetailResponseSchema.parse(b),
    });
    return res.data;
  }

  /**
   * Every step: prepare (the creator defaults to the wallet's account), check, send, report the hash and wait. A report
   * that fails does not stop the wait: Revvy also finds the launch on chain.
   */
  async launch(
    input: Omit<LaunchInput, 'creator'> & { creator?: string },
    wallet: LaunchWallet,
    options: PrepareOptions & WaitOptions & SendOptions = {},
  ): Promise<LaunchResult> {
    const creator = input.creator ?? wallet.account?.address;
    if (!creator) {
      throw new RevvyError({
        code: 'WALLET_UNSUPPORTED',
        message: 'The wallet client has no account: create it with the creator wallet as `account`.',
      });
    }
    const prepared = await this.prepare({ ...input, creator }, options);
    const sent = await this.send(prepared, wallet, options);
    let reportError: RevvyError | undefined;
    try {
      await this.submitted(sent.id, sent.hash);
    } catch (e) {
      reportError =
        e instanceof RevvyError
          ? e
          : new RevvyError({ code: 'NETWORK', message: 'The launch hash could not be reported.', cause: e });
    }
    const result = await this.wait(sent.id, options);
    return { prepared, sent, result, ...(reportError ? { reportError } : {}) };
  }

  async #status(id: string) {
    return this.#http.request({
      method: 'GET',
      path: `/launches/${encodeURIComponent(id)}`,
      retry: 'idempotent',
      parse: (b) => launchStatusResponseSchema.parse(b),
    });
  }

  async #clankerV5Launchpad(fresh: boolean): Promise<Launchpad> {
    if (!fresh && this.#launchpad && Date.now() - this.#launchpad.at < LAUNCHPAD_TTL_MS)
      return this.#launchpad.value;
    const res = await this.#http.request({
      method: 'GET',
      path: '/launchpads',
      retry: 'idempotent',
      parse: (b) => {
        const lp = launchpadsResponseSchema.parse(b).data.find((l) => l.id === 'clanker-v5');
        if (!lp) throw new Error('the catalog has no Clanker v5 launchpad');
        return lp;
      },
    });
    this.#launchpad = { at: Date.now(), value: res.data };
    return res.data;
  }

  /** Refuses a new prepare while this client's last launch for `creator` may still be pending or confirming. */
  async #assertNoOpenLaunch(creator: string): Promise<void> {
    const id = this.#open.get(creator);
    if (id === undefined) return;
    const now = await this.status(id);
    if (!OPEN_STATUSES.has(now.status)) {
      this.#open.delete(creator);
      return;
    }
    throw new RevvyError({
      code: 'LAUNCH_IN_PROGRESS',
      message: `Launch ${id} for this creator is still ${now.status}: follow it with wait(), or cancel it if nothing was sent.`,
      details: { launchId: id, status: now.status },
    });
  }

  /**
   * Runs the local check (on chain too for a dev buy on a non-ETH pair); a refused launch is cancelled (nothing was
   * signed) and the refusal thrown.
   */
  async #holdOrCancel(prepared: PreparedLaunch, account?: string): Promise<void> {
    try {
      await assertPreparedLaunchOnChain(prepared, {
        ...(account !== undefined ? { account } : {}),
        ...(this.#deployments !== undefined ? { deployments: this.#deployments } : {}),
        ...(this.#publicClient !== undefined ? { publicClient: this.#publicClient } : {}),
        ...(this.#devBuyPriceMoveBps !== undefined ? { devBuyPriceMoveBps: this.#devBuyPriceMoveBps } : {}),
      });
    } catch (e) {
      if (e instanceof PreparedTxMismatch) await this.#cancelQuietly(prepared.id, prepared.input.creator);
      throw e;
    }
  }

  async #cancelQuietly(id: string, creator: string): Promise<void> {
    try {
      await this.cancel(id);
    } catch {
      // the launch expires by itself at its deadline; the refusal is what the caller needs to see
      if (this.#open.get(creator.toLowerCase()) === id) this.#open.delete(creator.toLowerCase());
    }
  }

  #forget(id: string): void {
    for (const [creator, open] of this.#open) if (open === id) this.#open.delete(creator);
  }

  async #imageBlob(source: ImageSource): Promise<Blob> {
    if (source instanceof Blob) return source;
    if (source instanceof Uint8Array) return new Blob([source.slice()]);
    if (source instanceof ArrayBuffer) return new Blob([source]);
    const url = source instanceof URL ? source : parseHttpUrl(source);
    let res: Response;
    try {
      // the image host is not Revvy: the key is never sent there
      res = await this.#fetch(url.toString(), { method: 'GET' });
    } catch (e) {
      throw new RevvyError({
        code: 'NETWORK',
        message: `Could not download the image (${e instanceof Error ? e.message : 'unknown error'}).`,
      });
    }
    if (!res.ok) {
      throw new RevvyError({
        code: 'IMAGE_INVALID',
        message: `Downloading the image answered HTTP ${res.status}.`,
      });
    }
    const length = Number(res.headers.get('content-length'));
    if (Number.isFinite(length) && length > CLANKER_LIMITS.imageMaxBytes) {
      await res.body?.cancel().catch(() => undefined);
      throw new RevvyError({ code: 'IMAGE_INVALID', message: 'The image is larger than 2 MB.' });
    }
    return readCapped(res, CLANKER_LIMITS.imageMaxBytes);
  }
}

/**
 * Reads a download's body up to `max` bytes and stops as soon as it goes past it, so a host that sends no
 * `Content-Length` (or a wrong one) cannot make the SDK hold more than the limit in memory.
 */
async function readCapped(res: Response, max: number): Promise<Blob> {
  const type = res.headers.get('content-type') ?? '';
  if (!res.body) return new Blob([], { type });
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => undefined);
        throw new RevvyError({ code: 'IMAGE_INVALID', message: 'The image is larger than 2 MB.' });
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof RevvyError) throw e;
    throw new RevvyError({
      code: 'NETWORK',
      message: `Could not download the image (${e instanceof Error ? e.message : 'unknown error'}).`,
    });
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return new Blob([bytes], { type });
}

function parseHttpUrl(value: string): URL {
  let url: URL | null = null;
  try {
    url = new URL(value);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    throw new RevvyError({
      code: 'VALIDATION_FAILED',
      message: 'An image given as a string must be an http(s) URL; pass bytes or a Blob for a local file.',
    });
  }
  return url;
}
