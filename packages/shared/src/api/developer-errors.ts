import { LAUNCH_EXPIRY_TEXT } from '../constants/defaults.js';
import type { ApiErrorCode } from '../errors/codes.js';

/** Codes only the Launch API and the Developers pages return. */
export const DEVELOPER_ERROR_CODES = [
  'API_KEY_INVALID',
  'API_KEY_REVOKED',
  'API_KEY_EXPIRED',
  'IP_NOT_ALLOWED',
  'RULE_BLOCKED',
  'KEY_CAP_EXCEEDED',
  'LAUNCH_QUOTA',
  'MIND_NOT_AVAILABLE',
  'LAUNCHPAD_NOT_AVAILABLE',
  'CREATOR_REQUIRED',
  'CREATOR_MISMATCH',
  'DEVELOPER_API_DISABLED',
  'PROJECT_EXISTS',
  'KEY_LIMIT',
] as const satisfies readonly ApiErrorCode[];
export type DeveloperErrorCode = (typeof DEVELOPER_ERROR_CODES)[number];

/** The project launch rule a `RULE_BLOCKED` names in `details.rule`. */
export const PROJECT_RULE_NAMES = ['maxSpendWei', 'maxDevBuyWei', 'pairs', 'programs', 'creators'] as const;
export type ProjectRuleName = (typeof PROJECT_RULE_NAMES)[number];

/** Whose daily launches ran out, in `details.scope` of a `LAUNCH_QUOTA`. */
export const LAUNCH_QUOTA_SCOPES = ['key', 'project'] as const;
export type LaunchQuotaScope = (typeof LAUNCH_QUOTA_SCOPES)[number];

export interface DeveloperErrorAdvice {
  /** Short label for lists and badges. */
  title: string;
  /** What the developer does next, in one or two sentences. */
  advice: string;
}

/**
 * What to do about each code a key call or the Developers pages can return. One source for the Developers pages (launch
 * details, refusals), the developer docs, the SDK's error messages and the agent skill, so they never disagree.
 */
export const DEVELOPER_ERROR_ADVICE: Record<DeveloperErrorCode, DeveloperErrorAdvice> = {
  API_KEY_INVALID: {
    title: 'Key not recognised',
    advice:
      'Send the whole key as `Authorization: Bearer rvy_live_…`. If it was copied correctly, it was never a Revvy key: make a new one on the Developers page.',
  },
  API_KEY_REVOKED: {
    title: 'Key revoked',
    advice:
      'This key was revoked, rolled, or its project was deleted. Make a new key, or use the one that replaced it after a roll.',
  },
  API_KEY_EXPIRED: {
    title: 'Key expired',
    advice:
      'The key passed its expiry date. Roll it on the Developers page to get a new secret with the same settings.',
  },
  IP_NOT_ALLOWED: {
    title: 'IP not allowed',
    advice:
      "The request came from an address outside this key's IP list. Add the address (or its range) in the key's settings, or call from a listed address.",
  },
  RULE_BLOCKED: {
    title: 'Blocked by a launch rule',
    advice:
      'A project launch rule refused the launch; `details.rule` names it. Change the launch to fit the rule, or change the rule on the Launch rules page. Nothing was spent.',
  },
  KEY_CAP_EXCEEDED: {
    title: 'Above the key cap',
    advice:
      "The launch costs more than this key allows, or the key's cap is above the project's rule. Lower the dev buy, or raise the cap within the project's rule.",
  },
  LAUNCH_QUOTA: {
    title: 'Daily launches used',
    advice:
      'This key (or the whole project, see `details.scope`) used its launches for the UTC day. Wait `details.retryAfterSeconds`, use another key within the project limit, or ask for a higher limit in Settings.',
  },
  MIND_NOT_AVAILABLE: {
    title: 'No mind over the API',
    advice:
      'Launches made with a key have no mind. Leave `config.mindBps` out (or 0), and send no `mindDraftId` and no `clankerV5.startingCreditsWei`; the creator line gets the mind share.',
  },
  LAUNCHPAD_NOT_AVAILABLE: {
    title: 'Clanker v5 only',
    advice:
      'API keys launch on Clanker v5 only (`launchpad: "clanker-v5"`). Quantum mode and connecting an existing token are on the web only.',
  },
  CREATOR_REQUIRED: {
    title: 'Creator missing',
    advice: 'Name the wallet that will sign and own the launch in `creator`. Revvy never signs for it.',
  },
  CREATOR_MISMATCH: {
    title: 'Not the launch from its creator',
    advice: `The reported transaction is not this launch sent from the \`creator\` wallet (\`tx.from\`). Report the hash of the transaction the creator wallet sent for this launch, or send the prepared launch from that wallet. Do not prepare it again before it expires, ${LAUNCH_EXPIRY_TEXT}: the launch still waits for its own transaction.`,
  },
  DEVELOPER_API_DISABLED: {
    title: 'Launch API not open',
    advice: 'The Launch API is not open to this project yet. Check the API status page, or try again later.',
  },
  PROJECT_EXISTS: {
    title: 'Project exists',
    advice: 'A wallet owns one project. Open it on the Developers page, or sign in with another wallet.',
  },
  KEY_LIMIT: {
    title: 'Key limit reached',
    advice:
      'The project holds as many active keys as it may. Revoke a key you no longer use, or ask for a higher limit.',
  },
};

const GENERIC_ADVICE: DeveloperErrorAdvice = {
  title: 'Request refused',
  advice:
    'Read `error.message` for the reason. If it is not clear, contact Revvy with the `requestId` of the response.',
};

/** Advice for any code: the developer codes above, or a generic line quoting the request id for every other code. */
export function developerErrorAdvice(code: string): DeveloperErrorAdvice {
  return Object.hasOwn(DEVELOPER_ERROR_ADVICE, code)
    ? DEVELOPER_ERROR_ADVICE[code as DeveloperErrorCode]
    : GENERIC_ADVICE;
}
