import type { Address } from 'viem';
import {
  predictProgramPool,
  predictProgramPoolV4,
  programParamsFromRuleSet,
  programParamsV4FromRuleSet,
} from '../clanker/program-pool-address.js';
import type { LaunchpadId } from '../launchpads/registry.js';
import { isYapPresetId } from '../rules/presets.js';
import { buildRuleSet, needsRuleSetV4, type ProgramsConfig } from '../rules/resolve.js';
import { buildProgramRuleSet } from '../rules/resolve-v4.js';
import { SNOWBALL_TIER_IDS } from '../rules/snowball.js';
import deployments from './deployments.json' with { type: 'json' };
import {
  PROGRAM_FACTORY_V4B_RECORD,
  PROGRAM_FACTORY_V5B_RECORD,
  PROGRAM_FACTORY_V5C_RECORD,
  PROGRAM_V4_DEFAULT_CLAIM_DELAY,
  type ProgramFactoryKey,
  programLaunchFactoryKey,
} from './program-factories.js';

interface ChainRecord {
  clanker?: { factory?: string };
  clankerTax?: { factory?: string };
  clankerTaxV3?: { factory?: string };
  /** The Revvy Security Safe the Security scan pays: per environment, so a canary and production on one chain differ. */
  securitySafe?: string;
  /** Security Safes the project used before `securitySafe`; tokens launched under them still pay them, so they stay readable. */
  securitySafeHistory?: string[];
  /** The Snowball drop factory. Absent until it is deployed: that keeps Snowball off. */
  snowballDropFactory?: string;
  /** Snowball drop factories used before `snowballDropFactory`; tokens launched against them keep paying their clones, so they stay readable. */
  snowballDropFactoryHistory?: string[];
  /** Quantum launchers, the current one first. Absent until deployed: that keeps Quantum mode off. Older launchers stay
   *  listed because their WotsVaults keep receiving fees and need indexing. */
  quantumLaunchers?: string[];
  [key: string]: unknown;
}
type Records = Record<string, ChainRecord | undefined>;

const lower = (a: string): Address => a.toLowerCase() as Address;

/**
 * The vault factories a launch transaction may target on `chainId`, lowercase, per Clanker launchpad: the deployment
 * record's factory plus the any-quote factory that the program pool records name. `null` when the record has no entry
 * for the chain (a local chain): the caller has no list to hold the transaction against.
 */
export function deployedLaunchFactories(
  chainId: number,
  records: Records = deployments as Records,
): { clanker: Address[]; 'clanker-v5': Address[] } | null {
  const entry = records[String(chainId)];
  if (!entry) return null;
  const v5 = new Set<Address>();
  if (entry.clankerTax?.factory) v5.add(lower(entry.clankerTax.factory));
  if (entry.clankerTaxV3?.factory) v5.add(lower(entry.clankerTaxV3.factory));
  for (const value of Object.values(entry)) {
    const v2 = (value as { v5FactoryV2?: unknown } | null)?.v5FactoryV2;
    if (typeof v2 === 'string') v5.add(lower(v2));
  }
  return {
    clanker: entry.clanker?.factory ? [lower(entry.clanker.factory)] : [],
    'clanker-v5': [...v5],
  };
}

/** The Security Safe of the deployment record on `chainId` (lowercase); `null` while none is recorded, which keeps the Security scan off. */
export function deployedSecuritySafe(
  chainId: number,
  records: Records = deployments as Records,
): Address | null {
  const safe = records[String(chainId)]?.securitySafe;
  return typeof safe === 'string' && /^0x[0-9a-fA-F]{40}$/.test(safe) ? lower(safe) : null;
}

/**
 * Every Security Safe the deployment record on `chainId` has named (lowercase): the current one first, then the earlier ones.
 * Only the current one is used for a new launch; the list tells a token's old Security payee from an unknown address.
 */
export function deployedSecuritySafes(chainId: number, records: Records = deployments as Records): Address[] {
  const entry = records[String(chainId)];
  const all = [entry?.securitySafe, ...(entry?.securitySafeHistory ?? [])];
  const valid = all.filter((a): a is string => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a));
  return [...new Set(valid.map(lower))];
}

/** The Snowball drop factory of the deployment record on `chainId` (lowercase); `null` while none is recorded, which keeps Snowball off. */
export function deployedSnowballFactory(
  chainId: number,
  records: Records = deployments as Records,
): Address | null {
  const factory = records[String(chainId)]?.snowballDropFactory;
  return typeof factory === 'string' && /^0x[0-9a-fA-F]{40}$/.test(factory) ? lower(factory) : null;
}

/**
 * Every Snowball drop factory of the record on `chainId` (lowercase, the current one first): clones of the earlier ones still
 * receive money and need rounds, holds and a page. Empty while none is recorded.
 */
export function deployedSnowballFactories(
  chainId: number,
  records: Records = deployments as Records,
): Address[] {
  const entry = records[String(chainId)];
  const all = [entry?.snowballDropFactory, ...(entry?.snowballDropFactoryHistory ?? [])];
  const valid = all.filter((a): a is string => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a));
  return [...new Set(valid.map(lower))];
}

/** Every Quantum launcher of the record on `chainId` (lowercase, the current one first); empty while none is recorded. */
export function deployedQuantumLaunchers(
  chainId: number,
  records: Records = deployments as Records,
): Address[] {
  const all = records[String(chainId)]?.quantumLaunchers ?? [];
  const valid = all.filter((a): a is string => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a));
  return [...new Set(valid.map(lower))];
}

/** The launcher new Quantum launches use on `chainId`, `null` while none is recorded. */
export function deployedQuantumLauncher(
  chainId: number,
  records: Records = deployments as Records,
): Address | null {
  return deployedQuantumLaunchers(chainId, records)[0] ?? null;
}

/** The v3 vault factory of the deployment record on `chainId` (lowercase), `null` while none is recorded. */
export function deployedLaunchFactoryV3(
  chainId: number,
  records: Records = deployments as Records,
): Address | null {
  const factory = records[String(chainId)]?.clankerTaxV3?.factory;
  return factory ? lower(factory) : null;
}

/**
 * The record key of the newest factory a launch uses: the second instance (which also takes adopt vaults) once it is
 * recorded, else the first. `null` where the launchpad has no program factory.
 */
function v5Key(
  chainId: number,
  launchpad: LaunchpadId,
  records: Records,
): ProgramFactoryKey | typeof PROGRAM_FACTORY_V5B_RECORD | typeof PROGRAM_FACTORY_V5C_RECORD | null {
  const kind = programLaunchFactoryKey(launchpad, true);
  if (kind === null) return null;
  const entry = records[String(chainId)];
  if (entry?.[PROGRAM_FACTORY_V5C_RECORD]) return PROGRAM_FACTORY_V5C_RECORD;
  return entry?.[PROGRAM_FACTORY_V5B_RECORD] ? PROGRAM_FACTORY_V5B_RECORD : kind;
}

/**
 * The program pool factory and clone implementation a new program launch on `launchpad` uses, from the record. `flexible`
 * is the server's flexible-factory switch: a Clanker v5 launch then uses the flexible factory instead of the generic one.
 */
export function deployedProgramPool(
  chainId: number,
  launchpad: LaunchpadId,
  records: Records = deployments as Records,
  flexible = false,
  /** the launch goes through the v3 vault factory: its programs use the second flexible instance */
  v3 = false,
  /** the launch goes through the newest factory, which takes both Clanker launchpads and every vault factory */
  v5 = false,
): { factory: Address; implementation: Address } | null {
  const key:
    | ProgramFactoryKey
    | typeof PROGRAM_FACTORY_V4B_RECORD
    | typeof PROGRAM_FACTORY_V5B_RECORD
    | typeof PROGRAM_FACTORY_V5C_RECORD
    | null = v5
    ? v5Key(chainId, launchpad, records)
    : v3 && launchpad === 'clanker-v5'
      ? PROGRAM_FACTORY_V4B_RECORD
      : flexible && launchpad === 'clanker-v5'
        ? 'programPoolV4'
        : programLaunchFactoryKey(launchpad);
  const rec = key ? (records[String(chainId)]?.[key] as { factory?: string; implementation?: string }) : null;
  if (!rec?.factory || !rec.implementation) return null;
  return { factory: lower(rec.factory), implementation: lower(rec.implementation) };
}

/** The Snowball part of a rule set build for `vault`: the factory the caller names or the record holds, with the picked tier. */
function snowballContext(
  a: { chainId: number; vault: Address; programs: ProgramsConfig; snowballFactory?: Address | null },
  records: Records,
): { factory: string; vault: string; tierId: number } | null {
  if (!a.programs.snowball) return null;
  const factory =
    a.snowballFactory === undefined
      ? deployedSnowballFactory(a.chainId, records)
      : (a.snowballFactory ?? null);
  return factory
    ? { factory: lower(factory), vault: a.vault, tierId: SNOWBALL_TIER_IDS[a.programs.snowball.tier] }
    : null;
}

/**
 * The program pool a launch with `programs` must send the treasury line to, computed from the deployment record and the
 * reviewed picks (the same functions the server predicts with). A Yap launch, and a launch on a server whose v5 launches
 * use the flexible factory, are predicted with the flexible factory and per-branch claim delays; any other launch with the
 * generic or older factory and its plain params. `undefined` when it cannot be computed here: no record for the factory on
 * this chain, or picks that cannot be combined.
 */
export function expectedProgramPool(
  a: {
    chainId: number;
    launchpad: LaunchpadId;
    vault: Address;
    programs: ProgramsConfig;
    /** the server's v5 launches use the flexible factory */
    flexible: boolean;
    /** the call goes to the v3 vault factory: programs and Yap are predicted with the second flexible instance */
    v3?: boolean;
    /** the server's launches with programs go through the newest factory (`programCapability.factoryV5`): every pick is predicted with it */
    v5?: boolean;
    /** the vault's Programs line in bps of its share: with the Security scan, the branch shares follow from it */
    treasuryBps?: number;
    /**
     * The Security Safe the server hashes into the rule set, as `/launchpads` serves it: a canary stack names its own, so the
     * record is not enough. `null`: the server offers no scan. Not given: the deployment record decides.
     */
    securitySafe?: Address | null;
    /**
     * The Snowball drop factory the server hashes into the rule set, as `/launchpads` serves it. `null`: the server offers
     * no Snowball. Not given: the deployment record decides.
     */
    snowballFactory?: Address | null;
  },
  records: Records = deployments as Records,
): Address | undefined {
  const v5 = a.v5 === true;
  const v3 = !v5 && a.v3 === true && a.launchpad === 'clanker-v5';
  // Yap, the Security scan and chosen schedules only exist on the flexible factories
  const v4 =
    v5 ||
    v3 ||
    needsRuleSetV4(a.programs) ||
    a.programs.presets.some((p) => isYapPresetId(p.id)) ||
    (a.flexible && a.launchpad === 'clanker-v5');
  const pool = deployedProgramPool(a.chainId, a.launchpad, records, v4, v3, v5);
  if (!pool) return undefined;
  try {
    if (v4) {
      const ruleSet = buildProgramRuleSet(a.programs, a.launchpad, {
        securitySafe:
          a.securitySafe === undefined
            ? deployedSecuritySafe(a.chainId, records)
            : a.securitySafe === null
              ? null
              : lower(a.securitySafe),
        snowball: snowballContext(a, records),
        ...(a.treasuryBps !== undefined ? { treasuryBps: a.treasuryBps } : {}),
        // the newest factory takes a claim delay at or above the cadence
        ...(v5 ? { longClaimDelays: true } : {}),
      });
      return predictProgramPoolV4({
        ...pool,
        vault: a.vault,
        params: programParamsV4FromRuleSet(ruleSet, { defaultClaimDelay: PROGRAM_V4_DEFAULT_CLAIM_DELAY }),
      });
    }
    return predictProgramPool({
      ...pool,
      vault: a.vault,
      params: programParamsFromRuleSet(buildRuleSet(a.programs)),
    });
  } catch {
    return undefined;
  }
}
