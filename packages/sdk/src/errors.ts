import {
  developerErrorAdvice,
  LAUNCH_EXPIRY_TEXT,
  LAUNCH_CONFIRMATION_GRACE_SECONDS as SHARED_CONFIRMATION_GRACE_SECONDS,
} from '@revvy/shared';
import type { ApiErrorCode } from './generated/contract.js';

/**
 * How long, in seconds, a launch still waiting for its transaction stays open past its signing deadline before it
 * expires. A reported hash that is refused leaves the launch open this long: do not prepare it again before then.
 */
/** Seconds after its deadline that an unsigned launch stays open (its slot held) before it expires. */
export const LAUNCH_CONFIRMATION_GRACE_SECONDS: number = SHARED_CONFIRMATION_GRACE_SECONDS;

/** Codes the SDK raises itself, before or after talking to the API. */
export type SdkErrorCode =
  /** the prepared transaction is not the launch that was asked for; nothing was signed */
  | 'PREPARED_TX_MISMATCH'
  /** the API could not be reached */
  | 'NETWORK'
  /** the API answered something the SDK cannot read */
  | 'INVALID_RESPONSE'
  /** the wallet client cannot send this launch (no account, or another chain than Base) */
  | 'WALLET_UNSUPPORTED'
  | 'WRONG_NETWORK'
  /** the wallet refused to sign; nothing was sent */
  | 'TX_REJECTED'
  /** the wallet failed while sending: the transaction may or may not be on chain */
  | 'SEND_FAILED'
  /** the wallet accepted the calls but no transaction hash came back in time */
  | 'SEND_PENDING';

export type RevvyErrorCode = ApiErrorCode | SdkErrorCode;

const SDK_ADVICE: Record<SdkErrorCode, string> = {
  PREPARED_TX_MISMATCH:
    'The transaction Revvy prepared does not match what you asked for, so it was not signed and the launch was cancelled. `mismatches` says what differs. If it names an unknown factory, update @tryrevvy/sdk.',
  NETWORK: 'The Revvy API could not be reached. Check the network and `baseUrl`, then try again.',
  INVALID_RESPONSE:
    'The API answered in a shape this SDK version does not know. Update @tryrevvy/sdk; if it is current, contact Revvy with the `requestId`.',
  WALLET_UNSUPPORTED:
    'Pass a viem wallet client with an account (a local account or a connected wallet) for the creator wallet.',
  WRONG_NETWORK: 'Launches are on Base (chain 8453). Switch the wallet client to Base and send again.',
  TX_REJECTED:
    'The wallet refused to sign. Nothing was sent and the launch was cancelled; prepare it again when ready.',
  SEND_FAILED:
    'The wallet failed while sending. The transaction may still reach the chain: follow the launch with `wait(id)`. If the wallet never sent it, call `cancel(id)` before preparing again.',
  SEND_PENDING:
    'The wallet accepted the launch but gave no transaction hash in time. Do not prepare it again: follow it with `wait(id)`.',
};

const SDK_CODES = new Set<string>(Object.keys(SDK_ADVICE));

/** Advice for API codes the Launch API shares with the web app, as they read for a key launch's report. */
const REPORT_ADVICE: Readonly<Record<string, string>> = {
  TX_REVERTED: `The reported transaction reverted. Send the prepared launch again from the creator wallet before its deadline, or report the transaction that landed. Do not prepare it again before it expires, ${LAUNCH_EXPIRY_TEXT}: the launch still waits for its own transaction.`,
};

/** What to do about `code`: the API's advice for its own codes, the SDK's for the codes it raises. */
export function errorAdvice(code: string): string {
  if (SDK_CODES.has(code)) return SDK_ADVICE[code as SdkErrorCode];
  return REPORT_ADVICE[code] ?? developerErrorAdvice(code).advice;
}

export interface RevvyErrorInit {
  code: RevvyErrorCode;
  message: string;
  /** HTTP status of the API answer; `null` for an error the SDK raised itself */
  status?: number | null;
  requestId?: string | null;
  retryAfterSeconds?: number | null;
  details?: Record<string, unknown>;
  cause?: unknown;
}

/**
 * Every failure of the SDK: an error answer of the API (its `code`, `message`, `details` and `requestId`) or a refusal
 * of the SDK itself. `advice` says what to do next. An API key never appears in an error.
 */
export class RevvyError extends Error {
  readonly code: RevvyErrorCode;
  readonly status: number | null;
  readonly requestId: string | null;
  /** Seconds to wait before the same call may succeed (`Retry-After` or `details.retryAfterSeconds`), when known. */
  readonly retryAfterSeconds: number | null;
  readonly details: Record<string, unknown> | undefined;
  readonly advice: string;

  constructor(init: RevvyErrorInit) {
    super(redactKeys(init.message), init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'RevvyError';
    this.code = init.code;
    this.status = init.status ?? null;
    this.requestId = init.requestId ?? null;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
    this.details = init.details === undefined ? undefined : redactDeep(init.details);
    this.advice = errorAdvice(init.code);
  }
}

/** One way the prepared transaction differs from the launch that was asked for. */
export interface PreparedMismatch {
  reason:
    | 'input'
    | 'chain'
    | 'factory'
    | 'creator'
    | 'account'
    | 'deadline'
    | 'amounts'
    | 'value'
    | 'launch-fee'
    | 'spend-cap'
    | 'attribution'
    | 'image'
    | 'metadata'
    | 'call'
    | 'dev-buy'
    | 'dev-buy-route';
  message: string;
}

/** The local check refused the prepared transaction before any signature; `mismatches` lists every difference found. */
export class PreparedTxMismatch extends RevvyError {
  readonly mismatches: readonly PreparedMismatch[];

  constructor(mismatches: readonly PreparedMismatch[], details?: Record<string, unknown>) {
    super({
      code: 'PREPARED_TX_MISMATCH',
      message: `The prepared launch was refused before signing: ${mismatches.map((m) => m.message).join(' ')}`,
      ...(details ? { details } : {}),
    });
    this.name = 'PreparedTxMismatch';
    this.mismatches = mismatches;
  }
}

/** A key, or anything that starts like one (a truncated or mistyped key is still a secret). */
const KEY_PATTERN = /rvy_live_[0-9A-Za-z]+/g;

/** `text` with every API key in it replaced, so no message, log line or error detail carries one. */
export function redactKeys(text: string): string {
  return text.replace(KEY_PATTERN, 'rvy_live_…');
}

function redactDeep(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'string' ? redactKeys(v) : v))) as Record<
    string,
    unknown
  >;
}
