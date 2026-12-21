import {
  type Address,
  concatHex,
  encodeAbiParameters,
  getAddress,
  getContractAddress,
  type Hex,
  keccak256,
} from 'viem';
import { ruleSetHash } from '../rules/encode.js';
import type { AnyRuleSet, RuleSet } from '../rules/schema.js';

export const BRANCH_MODES = ['distribute', 'draw'] as const;
export type BranchMode = (typeof BRANCH_MODES)[number];

const CADENCE_SECONDS = { daily: 86_400, weekly: 604_800 } as const;

/** What the pool clone is initialised with and what the factory hashes into the CREATE2 salt. */
export interface ProgramParams {
  ruleSetHash: Hex;
  engineVersion: number;
  /** Seconds between epochs. */
  cadence: number;
  branches: readonly {
    mode: BranchMode;
    bps: number;
    /** 0 for a draw branch. */
    maxPerWalletBps: number;
    /** Empty for a distribute branch. */
    prizeBps: readonly number[];
  }[];
}

const PARAMS_ABI = [
  {
    type: 'tuple',
    components: [
      { name: 'ruleSetHash', type: 'bytes32' },
      { name: 'engineVersion', type: 'uint8' },
      { name: 'cadence', type: 'uint32' },
      {
        name: 'branches',
        type: 'tuple[]',
        components: [
          { name: 'mode', type: 'uint8' },
          { name: 'bps', type: 'uint16' },
          { name: 'maxPerWalletBps', type: 'uint16' },
          { name: 'prizeBps', type: 'uint16[]' },
        ],
      },
    ],
  },
] as const;

/** Pool params for a validated rule set; throws (via the hash) when the rule set is invalid. */
export function programParamsFromRuleSet(rs: RuleSet): ProgramParams {
  return {
    ruleSetHash: ruleSetHash(rs),
    engineVersion: rs.engine,
    cadence: CADENCE_SECONDS[rs.cadence],
    branches: rs.branches.map((b) => ({
      mode: b.payout.kind,
      bps: b.bps,
      maxPerWalletBps: b.limits.maxPerWalletBps ?? 0,
      prizeBps: b.payout.kind === 'draw' ? [...b.payout.prizeBps] : [],
    })),
  };
}

/** `keccak256(abi.encode(params))`: the inner hash of the factory salt. */
export function programParamsHash(p: ProgramParams): Hex {
  return keccak256(
    encodeAbiParameters(PARAMS_ABI, [
      {
        ruleSetHash: p.ruleSetHash,
        engineVersion: p.engineVersion,
        cadence: p.cadence,
        branches: p.branches.map((b) => ({
          mode: BRANCH_MODES.indexOf(b.mode),
          bps: b.bps,
          maxPerWalletBps: b.maxPerWalletBps,
          prizeBps: [...b.prizeBps],
        })),
      },
    ]),
  );
}

/** EIP-1167 minimal proxy init code of `implementation` (OpenZeppelin `Clones`). */
function cloneInitCode(implementation: Address): Hex {
  return concatHex([
    '0x3d602d80600a3d3981f3363d3d373d3d3d363d73',
    implementation.toLowerCase() as Hex,
    '0x5af43d82803e903d91602b57fd5bf3',
  ]);
}

/** Factory salt: `keccak256(abi.encode(vault, keccak256(abi.encode(params))))`. */
export function programPoolSalt(vault: Address, p: ProgramParams): Hex {
  return keccak256(
    encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [vault, programParamsHash(p)]),
  );
}

/**
 * Address of the EIP-1167 clone the factory deploys for `(vault, params)`: CREATE2 from the factory with the minimal
 * proxy init code of `implementation` (OpenZeppelin `Clones.predictDeterministicAddress`).
 */
export function predictProgramPool(a: {
  factory: Address;
  implementation: Address;
  vault: Address;
  params: ProgramParams;
}): Address {
  const initCode = cloneInitCode(a.implementation);
  return getAddress(
    getContractAddress({
      opcode: 'CREATE2',
      from: a.factory,
      salt: programPoolSalt(a.vault, a.params),
      bytecodeHash: keccak256(initCode),
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// ProgramPoolV4: any cadence that is a whole number of hours, a claim delay per branch, up to eight branches. New params
// struct and CREATE2 salt; the V3 functions above are unchanged.
// ---------------------------------------------------------------------------------------------------------------------

export interface ProgramParamsV4 {
  ruleSetHash: Hex;
  engineVersion: number;
  /** Seconds between epochs: a multiple of 3600 in [3600, 604800]. */
  cadence: number;
  branches: readonly {
    mode: BranchMode;
    bps: number;
    /** 0 for a draw branch. */
    maxPerWalletBps: number;
    /** Seconds a new root waits before it opens; 0 for a draw branch. */
    claimDelay: number;
    prizeBps: readonly number[];
  }[];
}

const PARAMS_V4_ABI = [
  {
    type: 'tuple',
    components: [
      { name: 'ruleSetHash', type: 'bytes32' },
      { name: 'engineVersion', type: 'uint8' },
      { name: 'cadence', type: 'uint32' },
      {
        name: 'branches',
        type: 'tuple[]',
        components: [
          { name: 'mode', type: 'uint8' },
          { name: 'bps', type: 'uint16' },
          { name: 'maxPerWalletBps', type: 'uint16' },
          { name: 'claimDelay', type: 'uint32' },
          { name: 'prizeBps', type: 'uint16[]' },
        ],
      },
    ],
  },
] as const;

/**
 * V4 pool params for a validated rule set; throws (via the hash) when it is invalid. A schema 3 branch carries its claim
 * delay. An older rule set does not, so `defaultClaimDelay` (the claim delay the factory is configured for) applies to
 * every distribute branch of it.
 */
export function programParamsV4FromRuleSet(
  rs: AnyRuleSet,
  opts: { defaultClaimDelay: number },
): ProgramParamsV4 {
  return {
    ruleSetHash: ruleSetHash(rs),
    engineVersion: rs.engine,
    cadence: 'cadenceHours' in rs ? rs.cadenceHours * 3600 : CADENCE_SECONDS[rs.cadence],
    branches: rs.branches.map((b) => {
      const draw = b.payout.kind === 'draw';
      return {
        mode: b.payout.kind,
        bps: b.bps,
        maxPerWalletBps: b.limits.maxPerWalletBps ?? 0,
        claimDelay: draw ? 0 : 'claimDelay' in b ? b.claimDelay : opts.defaultClaimDelay,
        prizeBps: b.payout.kind === 'draw' ? [...b.payout.prizeBps] : [],
      };
    }),
  };
}

/** `keccak256(abi.encode(params))`: the inner hash of the V4 factory salt. */
export function programParamsHashV4(p: ProgramParamsV4): Hex {
  return keccak256(
    encodeAbiParameters(PARAMS_V4_ABI, [
      {
        ruleSetHash: p.ruleSetHash,
        engineVersion: p.engineVersion,
        cadence: p.cadence,
        branches: p.branches.map((b) => ({
          mode: BRANCH_MODES.indexOf(b.mode),
          bps: b.bps,
          maxPerWalletBps: b.maxPerWalletBps,
          claimDelay: b.claimDelay,
          prizeBps: [...b.prizeBps],
        })),
      },
    ]),
  );
}

/** V4 factory salt: `keccak256(abi.encode(vault, keccak256(abi.encode(params))))`. */
export function programPoolSaltV4(vault: Address, p: ProgramParamsV4): Hex {
  return keccak256(
    encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [vault, programParamsHashV4(p)]),
  );
}

/** Address of the clone the V4 factory deploys for `(vault, params)`. */
export function predictProgramPoolV4(a: {
  factory: Address;
  implementation: Address;
  vault: Address;
  params: ProgramParamsV4;
}): Address {
  return getAddress(
    getContractAddress({
      opcode: 'CREATE2',
      from: a.factory,
      salt: programPoolSaltV4(a.vault, a.params),
      bytecodeHash: keccak256(cloneInitCode(a.implementation)),
    }),
  );
}

/**
 * Address of the clone the newest factory (`ProgramPoolFactoryV5`) deploys for `(vault, params)`. Same params struct, salt and
 * clone as the V4 factory; only the factory address differs, so a pool of one is never a pool of the other.
 */
export const predictProgramPoolV5: typeof predictProgramPoolV4 = predictProgramPoolV4;
