import {
  errorAdvice,
  LAUNCH_CONFIRMATION_GRACE_SECONDS,
  PreparedTxMismatch,
  RevvyError,
  redactKeys,
} from '@tryrevvy/sdk';
import { DailyCapError, LedgerError } from './spend-ledger.js';

/** Codes the MCP raises itself (the SDK's and the API's codes pass through unchanged). */
export type McpRefusalCode =
  /** `send_launch` names a launch this server did not prepare, or one it already sent */
  | 'NOT_PREPARED_HERE'
  /** `send_launch` restates a name, symbol or dev buy other than the prepared launch's */
  | 'CONFIRMATION_MISMATCH'
  | 'SPEND_CAP_EXCEEDED'
  | 'DEV_BUY_CAP_EXCEEDED'
  | 'DAILY_CAP_EXCEEDED'
  /** the spend record cannot be read or written, so the daily cap cannot be counted */
  | 'SPEND_RECORD_UNAVAILABLE'
  /** a launch for another creator than the local signer */
  | 'CREATOR_NOT_SIGNER'
  | 'CREATOR_REQUIRED'
  /** `send_launch` for a launch that is being sent right now */
  | 'ALREADY_SENDING'
  /** `cancel_launch` for a launch whose transaction was sent or reported */
  | 'ALREADY_SENT'
  /** a local image file that is not a PNG, JPG, WebP or GIF up to 2 MB */
  | 'IMAGE_FILE_INVALID';

const ADVICE: Record<McpRefusalCode, string> = {
  NOT_PREPARED_HERE:
    'Use an id prepare_launch returned in this session (show its summary to the human first). A launch is sent once only; launch_status follows any launch.',
  CONFIRMATION_MISMATCH:
    'Nothing was sent. The name, symbol and dev buy must be exactly the ones in the prepared summary the human approved. If the human wants other values, prepare the launch again and show the new summary.',
  SPEND_CAP_EXCEEDED:
    'Nothing was sent. Ask the human for a smaller launch, or have them raise REVVY_MAX_SPEND_ETH in the MCP config.',
  DEV_BUY_CAP_EXCEEDED:
    'Nothing was sent. Use a smaller dev buy, or have the human raise REVVY_MAX_DEV_BUY_ETH in the MCP config.',
  DAILY_CAP_EXCEEDED:
    'Nothing was sent. The signer reached its spending limit for the last 24 hours (REVVY_MAX_SPEND_ETH_PER_DAY). Wait, or ask the human.',
  SPEND_RECORD_UNAVAILABLE:
    'Nothing was sent. The signer spend record could not be read or written; the human needs to check the file named in the message.',
  CREATOR_NOT_SIGNER:
    'With the local signer, launches are made by the signer wallet: leave `creator` out, or use the signer address.',
  CREATOR_REQUIRED: 'Pass `creator`: the address of the wallet that will sign the launch and own the token.',
  ALREADY_SENDING:
    'This launch is being sent right now. Follow it with launch_status instead of sending it again.',
  ALREADY_SENT:
    'Its transaction was sent, so it is not cancelled. Follow it with launch_status; prepare again only once it is failed or expired.',
  IMAGE_FILE_INVALID: 'Use a PNG, JPG, WebP or GIF file of at most 2 MB, or an http(s) URL of one.',
};

/** A refusal of the MCP itself; nothing was sent. */
export class McpRefusal extends Error {
  readonly code: McpRefusalCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: McpRefusalCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'McpRefusal';
    this.code = code;
    this.details = details;
  }
}

/** Advice for codes whose SDK wording names SDK methods the agent cannot call through this server. */
const REPORT_REFUSED = `The launch still waits for its own transaction until it expires, ${LAUNCH_CONFIRMATION_GRACE_SECONDS / 60} minutes after its deadline. Report the hash the creator wallet sent for this launch with report_launch_tx, or follow it with launch_status. Do not prepare or cancel it again before then: the signed launch can still land.`;

const TOOL_ADVICE: Record<string, string> = {
  CREATOR_MISMATCH: `The reported transaction is not this launch sent from the creator wallet. ${REPORT_REFUSED}`,
  TX_REVERTED: `The reported transaction reverted; the human may send the prepared launch again from the creator wallet. ${REPORT_REFUSED}`,
  LAUNCH_IN_PROGRESS:
    'A launch prepared for this creator is still open. If its transaction was sent, report it with report_launch_tx and follow it with launch_status. If it was never sent, cancel it with cancel_launch, then prepare again.',
  PREPARED_TX_MISMATCH:
    'The transaction Revvy prepared does not match what was asked for, so it was not signed and the launch was cancelled. `mismatches` says what differs; prepare it again. If it names an unknown factory, update @tryrevvy/mcp.',
  SEND_FAILED:
    'The wallet failed while sending. The transaction may still reach the chain: follow the launch with launch_status and do not prepare it again until it is failed or expired.',
  SEND_PENDING: 'The launch may still go live: follow it with launch_status. Do not prepare it again.',
  TX_REJECTED: 'Nothing was sent and the launch was cancelled; prepare it again when ready.',
};

export interface ToolError {
  code: string;
  message: string;
  advice: string;
  details?: Record<string, unknown>;
}

const MIN_SECRET_LENGTH = 6;

/**
 * Replaces every secret (the API key, the signer key, the keystore passphrase, the RPC URL, which often carries a
 * provider key) and anything shaped like a Revvy key. Hex secrets are matched in any letter case, with or without `0x`.
 */
export function makeRedactor(secrets: readonly string[]): (text: string) => string {
  const patterns = secrets
    .filter((s) => s.length >= MIN_SECRET_LENGTH)
    .flatMap((s) => (/^(0x)?[0-9a-fA-F]+$/.test(s) ? [s.replace(/^0x/, '')] : [s]))
    .sort((a, b) => b.length - a.length)
    .map((s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), /^[0-9a-fA-F]+$/.test(s) ? 'gi' : 'g'));
  return (text) => patterns.reduce((out, re) => out.replace(re, '[redacted]'), redactKeys(text));
}

/** What a failed tool call reports: the code, what happened and what to do next. */
export function describeError(e: unknown): ToolError {
  if (e instanceof McpRefusal) {
    return {
      code: e.code,
      message: e.message,
      advice: ADVICE[e.code],
      ...(e.details ? { details: e.details } : {}),
    };
  }
  if (e instanceof DailyCapError) {
    return {
      code: 'DAILY_CAP_EXCEEDED',
      message: e.message,
      advice: ADVICE.DAILY_CAP_EXCEEDED,
      details: {
        spentWei: e.spentWei.toString(),
        askedWei: e.askedWei.toString(),
        capWei: e.capWei.toString(),
      },
    };
  }
  if (e instanceof LedgerError) {
    return { code: 'SPEND_RECORD_UNAVAILABLE', message: e.message, advice: ADVICE.SPEND_RECORD_UNAVAILABLE };
  }
  if (e instanceof RevvyError) {
    const details: Record<string, unknown> = { ...(e.details ?? {}) };
    if (e instanceof PreparedTxMismatch) details.mismatches = e.mismatches;
    if (e.requestId) details.requestId = e.requestId;
    if (e.retryAfterSeconds !== null) details.retryAfterSeconds = e.retryAfterSeconds;
    return {
      code: e.code,
      message: e.message,
      advice: TOOL_ADVICE[e.code] ?? errorAdvice(e.code),
      ...(Object.keys(details).length > 0 ? { details } : {}),
    };
  }
  // anything else (a bug, a wallet or RPC failure): its first line only, never a stack
  const first = e instanceof Error ? (e.message.split('\n')[0] ?? '') : 'unknown error';
  return {
    code: 'INTERNAL',
    message: first || 'unknown error',
    advice: 'Try again; if it keeps failing, tell the human.',
  };
}

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}

/** A tool answer: `text` for the human and the model, `data` as structured content; both pass the redactor. */
export function toolResult(
  redact: (text: string) => string,
  text: string,
  data: Record<string, unknown>,
  isError = false,
): ToolResult {
  const structuredContent = JSON.parse(redact(JSON.stringify(data))) as Record<string, unknown>;
  return {
    content: [{ type: 'text', text: redact(text) }],
    structuredContent,
    ...(isError ? { isError: true } : {}),
  };
}

export function errorResult(redact: (text: string) => string, e: unknown): ToolResult {
  const error = describeError(e);
  return toolResult(redact, `${error.code}: ${error.message}\nWhat to do: ${error.advice}`, { error }, true);
}
