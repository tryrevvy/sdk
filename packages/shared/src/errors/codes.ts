/**
 * Error code catalog shared by API and UI (docs/06-api/index.md + docs/04-user-flows/index.md).
 * `DEV_BUY_ETH_ONLY` is used by contracts.md/endpoints.md but was missing from the catalog — added here.
 */
export const ERROR_HTTP_STATUS = {
  VALIDATION_FAILED: 400,
  SPLITS_INVALID: 400,
  TAX_RATE_INVALID: 400,
  SHARES_INVALID: 400,
  FALLBACK_UNAVAILABLE: 400,
  RECIPIENT_INVALID: 400,
  LAUNCHPAD_DISABLED: 400,
  CONNECT_DISABLED: 400,
  /** Quantum mode is off, has no usable launcher, or the launch's route cannot carry it */
  QUANTUM_DISABLED: 400,
  O1_QUOTE_UNSUPPORTED: 400,
  QUOTE_NOT_ENABLED: 400,
  DEV_BUY_ETH_ONLY: 400,
  DEV_BUY_UNAVAILABLE: 400,
  /** a launch body carried the retired standalone `prize` block */
  PRIZE_RETIRED: 400,
  PROGRAMS_DISABLED: 400,
  PROGRAMS_PRESET_DISABLED: 400,
  PROGRAMS_QUOTE_UNSUPPORTED: 400,
  PROGRAMS_NFT_NOT_ERC721: 400,
  PROGRAMS_NFT_SUPPLY_TOO_LARGE: 400,
  PROGRAMS_NFT_IDS_UNSCANNABLE: 400,
  PROGRAMS_YAP_EXCLUSIVE: 400,
  PROGRAMS_YAP_LAUNCHPAD: 400,
  PROGRAMS_YAP_GATES: 400,
  MIX_NEEDS_FACTORY_V5: 400,
  INSUFFICIENT_ETH: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  /** a launch made with an API key asked for a mind share or a mind draft; key launches have no mind */
  MIND_NOT_AVAILABLE: 400,
  /** an API key call named a launchpad other than Clanker v5, or a route keys cannot use (Quantum, connect) */
  LAUNCHPAD_NOT_AVAILABLE: 400,
  /** an API key launch named no creator wallet */
  CREATOR_REQUIRED: 400,
  IMAGE_INVALID: 400,
  TURNSTILE_REQUIRED: 400,
  SIWE_EXPIRED: 401,
  AUTH_INVALID_MESSAGE: 401,
  AUTH_INVALID_SIGNATURE: 401,
  /** no API key, a malformed one, or one Revvy does not know */
  API_KEY_INVALID: 401,
  /** the API key was revoked, rolled past its overlap, or its project was deleted */
  API_KEY_REVOKED: 401,
  API_KEY_EXPIRED: 401,
  FORBIDDEN: 403,
  TURNSTILE_FAILED: 403,
  WALLET_BALANCE_LOW: 403,
  SANCTIONED_ADDRESS: 403,
  REGION_BLOCKED: 403,
  /** the request came from an address outside the API key's IP allowlist */
  IP_NOT_ALLOWED: 403,
  /** a project launch rule refused the launch; `details.rule` names it */
  RULE_BLOCKED: 403,
  /** above the API key's own cap, or a key cap above the project's rule */
  KEY_CAP_EXCEEDED: 403,
  NOT_FOUND: 404,
  TX_NOT_FOUND: 404,
  /** the Launch API is off, or not open to this project's owner wallet yet */
  DEVELOPER_API_DISABLED: 404,
  /** a Security report that was taken down; its file stays a plain 404 */
  REPORT_HIDDEN: 410,
  O1_FEE_MISMATCH: 409,
  PROGRAMS_TREASURY_CONFLICT: 409,
  PROGRAMS_FACTORY_MISMATCH: 409,
  PROGRAMS_V5_NOT_READY: 409,
  IDEMPOTENCY_CONFLICT: 409,
  LAUNCH_IN_PROGRESS: 409,
  CONNECT_NOT_ELIGIBLE: 409,
  CONNECT_IN_PROGRESS: 409,
  CONNECT_HANDED_OVER: 409,
  INVALID_STATE: 409,
  ALREADY_REPORTED: 409,
  MIND_EXISTS: 409,
  /** the wallet already owns a developer project */
  PROJECT_EXISTS: 409,
  /** the project already has as many active API keys as it may */
  KEY_LIMIT: 409,
  TX_REVERTED: 422,
  FIXED_SETTING: 422,
  /** the launch transaction was sent by a wallet other than the launch's creator */
  CREATOR_MISMATCH: 422,
  RATE_LIMITED: 429,
  GENERATION_LIMIT: 429,
  /** the API key or its project used its launches for the UTC day; `details.scope`, `details.retryAfterSeconds` */
  LAUNCH_QUOTA: 429,
  INTERNAL: 500,
  O1_SALT_MINING_TIMEOUT: 503,
  UPSTREAM_UNAVAILABLE: 503,
  GENERATION_UNAVAILABLE: 503,
  INDEXER_LAGGING: 503,
} as const;

export type ApiErrorCode = keyof typeof ERROR_HTTP_STATUS;
export const API_ERROR_CODES = Object.keys(ERROR_HTTP_STATUS) as ApiErrorCode[];

/** Codes raised only by the UI (never returned by the API). */
export const UI_ONLY_ERROR_CODES = [
  'WALLET_NOT_CONNECTED',
  'WRONG_NETWORK',
  'TX_REJECTED',
  'INSUFFICIENT_TREASURY',
  'NOT_OWNER',
] as const;
export type UiOnlyErrorCode = (typeof UI_ONLY_ERROR_CODES)[number];

export type ErrorCode = ApiErrorCode | UiOnlyErrorCode;

/** API error envelope body: `{ error: { code, message, details?, requestId } }`. */
export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; details?: Record<string, unknown>; requestId: string };
}

/** Domain error carrying a catalog code; thrown by shared validators and mapped to the envelope by the API. */
export class RevvyError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(`${code}: ${message}`);
    this.name = 'RevvyError';
  }
}
