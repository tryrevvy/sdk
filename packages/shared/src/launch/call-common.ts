import { type Address, zeroAddress } from 'viem';
import {
  deployedLaunchFactories,
  deployedSecuritySafe,
  deployedSnowballFactory,
  expectedProgramPool,
} from '../constants/launch-factories.js';
import type { LaunchpadId } from '../launchpads/registry.js';
import { type buildRuleSet, needsRuleSetV4, yapPickOf } from '../rules/resolve.js';

/**
 * The deployment-record reads the launch-call checks make. The bundled record is the default; a client may pass readers
 * over another record (a canary stack, a test), and the web passes the ones it imports so its module seams keep working.
 */
export interface LaunchRecordReaders {
  deployedLaunchFactories: (chainId: number) => ReturnType<typeof deployedLaunchFactories>;
  deployedSecuritySafe: (chainId: number) => Address | null;
  deployedSnowballFactory: (chainId: number) => Address | null;
  expectedProgramPool: (
    a: Parameters<typeof expectedProgramPool>[0],
  ) => ReturnType<typeof expectedProgramPool>;
}

/** The readers over the deployment record bundled with this package. */
export const BUNDLED_LAUNCH_RECORD: LaunchRecordReaders = {
  deployedLaunchFactories: (chainId) => deployedLaunchFactories(chainId),
  deployedSecuritySafe: (chainId) => deployedSecuritySafe(chainId),
  deployedSnowballFactory: (chainId) => deployedSnowballFactory(chainId),
  expectedProgramPool: (a) => expectedProgramPool(a),
};

/** The transaction target is one of `known`; with no list (a chain the deployment record does not cover) nothing is held against it. */
export function isKnownFactory(to: string | undefined, known: readonly string[] | null | undefined): boolean {
  if (!known) return true;
  return to !== undefined && known.some((a) => a.toLowerCase() === to.toLowerCase());
}

/**
 * The Security Safe the pool prediction may use. On the production site it is the deployment record's and nothing else: a
 * compromised API could serve its own address, so a served value that differs from the record, or one with no record behind
 * it, is refused (`null`). Elsewhere (a canary stack names its own Safe) the served value is used. `undefined`: the record decides.
 */
export function trustedSecuritySafe(
  served: string | null | undefined,
  chainId: number,
  production: boolean,
  record: LaunchRecordReaders = BUNDLED_LAUNCH_RECORD,
): string | null | undefined {
  if (served === null || served === undefined) return undefined;
  if (!production) return served;
  const recorded = record.deployedSecuritySafe(chainId);
  return recorded !== null && recorded === served.toLowerCase() ? undefined : null;
}

/**
 * The Snowball factory the pool prediction may use. On the production site it is the deployment record's and nothing else:
 * the factory decides the address of the clone that the Snowball branch pays, so a served factory that differs from the
 * record, or one with no record behind it, is refused (`null`). Elsewhere (a canary stack names its own) the served value is
 * used. `undefined`: the record decides.
 */
export function trustedSnowballFactory(
  served: string | null | undefined,
  chainId: number,
  production: boolean,
  record: LaunchRecordReaders = BUNDLED_LAUNCH_RECORD,
): string | null | undefined {
  if (served === null || served === undefined) return undefined;
  if (!production) return served;
  const recorded = record.deployedSnowballFactory(chainId);
  return recorded !== null && recorded === served.toLowerCase() ? undefined : null;
}

export interface TreasuryBody {
  config?: { treasuryBps?: number | undefined; treasuryTo?: string | undefined } | undefined;
  programs?: Parameters<typeof buildRuleSet>[0] | undefined;
  prize?: unknown;
}

export interface TreasuryExpectationOptions {
  /** the server's v5 program launches use the flexible factory (`programCapability.flexible`) */
  flexible?: boolean;
  /** the call goes to the v3 vault factory: programs and Yap are predicted with the second flexible instance */
  v3?: boolean;
  /** the Security Safe the launchpad served with the scan; see `trustedSecuritySafe` */
  servedSecuritySafe?: string | null;
  /** the server's program launches on this launchpad use the newest factory: every pick is predicted with it */
  factoryV5?: boolean;
  /** the Snowball factory the launchpad served with Snowball; see `trustedSnowballFactory` */
  servedSnowballFactory?: string | null;
  /**
   * The caller runs against production: the deployment record alone decides the Safe and the Snowball factory. Always
   * explicit, so no client trusts a served address by default.
   */
  production: boolean;
  /** the deployment record the prediction reads; the bundled one by default */
  record?: LaunchRecordReaders;
}

/**
 * Where the launch call must send the treasury line: the program pool for a launch with programs (computed here from the
 * reviewed picks and the vault the API predicted), the typed wallet when the treasury is on, the zero address when it is
 * off. `undefined` when it cannot be known here (a chain with no record, or a prize draw). `null` when it must be known and
 * is not: a Yap launch, or a launch on a server using the flexible factory, whose pool this client cannot compute. The
 * caller refuses to sign then.
 */
export function expectedTreasuryTo(
  body: TreasuryBody,
  launchpad: LaunchpadId,
  chainId: number,
  predictedVault: string,
  options: TreasuryExpectationOptions,
): string | undefined | null {
  const flexible = options.flexible ?? false;
  const v3 = options.v3 ?? false;
  const factoryV5 = options.factoryV5 ?? false;
  const { production } = options;
  const record = options.record ?? BUNDLED_LAUNCH_RECORD;
  if (body.prize) return undefined;
  if (body.programs) {
    // the served Safe only matters to a launch that carries the scan; the pool cannot be trusted when it is refused
    const safe = body.programs.security
      ? trustedSecuritySafe(options.servedSecuritySafe ?? null, chainId, production, record)
      : undefined;
    if (safe === null) return null;
    // the same for the factory that fixes the clone address of the Snowball branch
    const dropFactory = body.programs.snowball
      ? trustedSnowballFactory(options.servedSnowballFactory ?? null, chainId, production, record)
      : undefined;
    if (dropFactory === null) return null;
    const pool = record.expectedProgramPool({
      chainId,
      launchpad,
      vault: predictedVault as Address,
      programs: body.programs,
      flexible,
      v3,
      v5: factoryV5,
      ...(safe !== undefined ? { securitySafe: safe as Address } : {}),
      ...(dropFactory !== undefined ? { snowballFactory: dropFactory as Address } : {}),
      ...(body.config?.treasuryBps !== undefined ? { treasuryBps: body.config.treasuryBps } : {}),
    });
    if (pool) return pool;
    return flexible || v3 || factoryV5 || yapPickOf(body.programs) || needsRuleSetV4(body.programs)
      ? null
      : undefined;
  }
  if (!body.config) return undefined;
  return (body.config.treasuryBps ?? 0) > 0 ? body.config.treasuryTo : zeroAddress;
}
