import type { RevvyError } from './errors.js';
import type {
  KeyLaunchResponse,
  LaunchInput,
  Launchpad,
  LaunchStatusResponse,
} from './generated/contract.js';

/** What the local check holds a prepared launch to, besides the caller's own input. Fixed when the launch is prepared. */
export interface CheckContext {
  /** The public URL of the token image the launch uses (from `uploadImage`), or `null` when the SDK does not know it. */
  imageUrl: string | null;
  /** The most the launch transaction may carry, in wei (decimal string). */
  maxSpendWei: string;
  /** The origin token images must be served from (`mediaUrl` of the client). */
  mediaUrl: string;
  /** The program pool factory switches of the Clanker v5 launchpad when the launch was prepared (`programCapability`). */
  flexible: boolean;
  factoryV5: boolean;
  /** The Security Safe and Snowball factory the launchpad served; held to the bundled deployment record. */
  securitySafe: string | null;
  snowballFactory: string | null;
}

/**
 * A launch the API prepared, as it answered (`tx`, `feeSummary`, `clankerV5.deadline`…), together with the input it was
 * prepared from and what the local check holds it to. Pass it to `send`, or hand `tx` to another wallet after
 * `checkPreparedLaunch` passes.
 */
export interface PreparedLaunch extends KeyLaunchResponse {
  input: LaunchInput;
  check: CheckContext;
}

/** How the launch transaction left the wallet. */
export type SendPath =
  /** ERC-5792 `wallet_sendCalls` with the `dataSuffix` capability (smart wallets) */
  | 'sendCalls'
  /** a plain transaction whose data ends with the attribution suffix (EOAs, wallets without the capability) */
  | 'transaction';

export interface SentLaunch {
  id: string;
  /** The launch transaction hash (for `sendCalls`, read from the bundle's receipt; never the bundle id). */
  hash: `0x${string}`;
  via: SendPath;
}

/** A launch that reached an end state: live (with its token), failed or expired. */
export type SettledLaunch = LaunchStatusResponse & {
  status: Exclude<LaunchStatusResponse['status'], 'pending_tx' | 'confirming'>;
};

/** `wait()` ran out of time while the launch was still pending or confirming: keep following it, never prepare it again. */
export interface PendingLaunch {
  id: string;
  status: 'pending';
  /** the last status the API reported */
  lastStatus: 'pending_tx' | 'confirming';
}

export type WaitResult = SettledLaunch | PendingLaunch;

/** The reward programs a Clanker v5 launch may pick right now (from the launchpad catalog). */
export interface LaunchPrograms {
  /** Clanker v5 launches are open */
  enabled: boolean;
  unavailableReason?: string;
  /** preset ids `programs.presets[].id` may use */
  presets: Launchpad['programs'];
  yap: boolean;
  /** `programs.security` (the Security scan) is offered */
  security: boolean;
  /** `programs.snowball` is offered */
  snowball: boolean;
  /** programs may run on their own schedules (`params.everyHours`) and Yap may share a pool */
  composable: boolean;
  /** `eth`: programs only on ETH-paired launches; `any`: on every visible pair except `heldQuotes` */
  pairs: Launchpad['programCapability']['pairs'];
  heldQuotes: string[];
}

export interface LaunchResult {
  prepared: PreparedLaunch;
  sent: SentLaunch;
  /** where the launch ended up, or `pending` when `timeoutMs` ran out first */
  result: WaitResult;
  /** why the transaction hash could not be reported; Revvy still finds the launch on chain */
  reportError?: RevvyError;
}
