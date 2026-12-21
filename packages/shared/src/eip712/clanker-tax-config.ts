import { type Address, type Hex, hashTypedData, keccak256, stringToBytes } from 'viem';
import { CHAIN_ID } from '../constants/chain.js';
import type { FallbackKind } from '../types/config.js';
import { revvyDomain } from './revvy-config.js';

/**
 * `ClankerTaxConfigHashLib` / `ClankerTaxVaultFactory` EIP-712 type: the vault split and fallback plus every tax term the
 * creator chooses on a Clanker v5 launch. Domain as for `RevvyConfig` (name "Revvy", version "1"), verifying contract =
 * the `ClankerTaxVaultFactory`.
 */
export const clankerTaxConfigTypes = {
  RevvyClankerTaxConfig: [
    { name: 'creator', type: 'address' },
    { name: 'launchId', type: 'bytes32' },
    { name: 'mindBps', type: 'uint16' },
    { name: 'treasuryBps', type: 'uint16' },
    { name: 'creatorBps', type: 'uint16' },
    { name: 'fallbackKind', type: 'uint8' },
    { name: 'treasuryTo', type: 'address' },
    { name: 'paramsHash', type: 'bytes32' },
    { name: 'quote', type: 'address' },
    { name: 'buyTaxRate', type: 'uint32' },
    { name: 'sellTaxRate', type: 'uint32' },
    { name: 'burnShare', type: 'uint32' },
    { name: 'dividendShare', type: 'uint32' },
    { name: 'minimumDividendHolding', type: 'uint256' },
    { name: 'launchSupply', type: 'uint256' },
    { name: 'antiSnipeEnabled', type: 'bool' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export const CLANKER_TAX_CONFIG_TYPEHASH: Hex = keccak256(
  stringToBytes(
    'RevvyClankerTaxConfig(address creator,bytes32 launchId,uint16 mindBps,uint16 treasuryBps,uint16 creatorBps,uint8 fallbackKind,address treasuryTo,bytes32 paramsHash,address quote,uint32 buyTaxRate,uint32 sellTaxRate,uint32 burnShare,uint32 dividendShare,uint256 minimumDividendHolding,uint256 launchSupply,bool antiSnipeEnabled,uint256 deadline)',
  ),
);

export interface ClankerTaxConfigMessage {
  creator: Address;
  launchId: Hex;
  mindBps: number;
  treasuryBps: number;
  creatorBps: number;
  /** BURN (0) or CREATOR (2); the vault refuses HOLDERS. */
  fallbackKind: FallbackKind;
  treasuryTo: Address;
  paramsHash: Hex;
  /** Native ETH is the zero address; USDC otherwise. */
  quote: Address;
  /** Tax rates and shares on Clanker's scale: 1% = 1,000,000. */
  buyTaxRate: number;
  sellTaxRate: number;
  burnShare: number;
  dividendShare: number;
  minimumDividendHolding: bigint;
  launchSupply: bigint;
  antiSnipeEnabled: boolean;
  /** The launch deadline (unix seconds). */
  deadline: bigint;
}

export function buildClankerTaxConfigTypedData(args: {
  verifyingContract: Address;
  message: ClankerTaxConfigMessage;
  chainId?: number;
}) {
  return {
    domain: revvyDomain(args.verifyingContract, args.chainId ?? CHAIN_ID),
    types: clankerTaxConfigTypes,
    primaryType: 'RevvyClankerTaxConfig' as const,
    message: args.message,
  };
}

/**
 * `configHash` of a Clanker v5 vault, as stored in the vault and emitted in `ClankerTaxVaultCreated`. Equals
 * `ClankerTaxVaultFactory.configDigest(creator, launchId, cfg, input)`.
 */
export function hashClankerTaxConfig(args: {
  verifyingContract: Address;
  message: ClankerTaxConfigMessage;
  chainId?: number;
}): Hex {
  return hashTypedData(buildClankerTaxConfigTypedData(args));
}
