import { type Address, type Hex, hashTypedData, keccak256, stringToBytes } from 'viem';
import { CHAIN_ID } from '../constants/chain.js';
import { type ClankerTaxConfigMessage, clankerTaxConfigTypes } from './clanker-tax-config.js';
import { revvyDomain } from './revvy-config.js';

/**
 * `ClankerTaxConfigHashLibV3` / `ClankerTaxVaultFactoryV3` EIP-712 type: the v2 fields plus `imageHash` and
 * `metadataHash`, the keccak256 of the exact UTF-8 bytes the v3 launch writes to Clanker as the token's `image` and
 * `metadata`. Domain as for v2 (name "Revvy", version "1"), verifying contract = the `ClankerTaxVaultFactoryV3`.
 */
export const clankerTaxConfigV3Types = {
  RevvyClankerTaxConfig: [
    ...clankerTaxConfigTypes.RevvyClankerTaxConfig,
    { name: 'imageHash', type: 'bytes32' },
    { name: 'metadataHash', type: 'bytes32' },
  ],
} as const;

export const CLANKER_TAX_CONFIG_V3_TYPEHASH: Hex = keccak256(
  stringToBytes(
    'RevvyClankerTaxConfig(address creator,bytes32 launchId,uint16 mindBps,uint16 treasuryBps,uint16 creatorBps,uint8 fallbackKind,address treasuryTo,bytes32 paramsHash,address quote,uint32 buyTaxRate,uint32 sellTaxRate,uint32 burnShare,uint32 dividendShare,uint256 minimumDividendHolding,uint256 launchSupply,bool antiSnipeEnabled,uint256 deadline,bytes32 imageHash,bytes32 metadataHash)',
  ),
);

/** The token's Clanker metadata a v3 launch writes (`ClankerTaxMetadata`); an empty string writes no key. */
export interface ClankerLaunchMetadata {
  image: string;
  metadata: string;
}

export function launchMetadataHashes(m: ClankerLaunchMetadata): { imageHash: Hex; metadataHash: Hex } {
  return { imageHash: keccak256(stringToBytes(m.image)), metadataHash: keccak256(stringToBytes(m.metadata)) };
}

export function buildClankerTaxConfigV3TypedData(args: {
  verifyingContract: Address;
  message: ClankerTaxConfigMessage;
  launchMetadata: ClankerLaunchMetadata;
  chainId?: number;
}) {
  return {
    domain: revvyDomain(args.verifyingContract, args.chainId ?? CHAIN_ID),
    types: clankerTaxConfigV3Types,
    primaryType: 'RevvyClankerTaxConfig' as const,
    message: { ...args.message, ...launchMetadataHashes(args.launchMetadata) },
  };
}

/**
 * `configHash` of a v3 vault, as stored in the vault and emitted in `ClankerTaxVaultCreated`. Equals
 * `ClankerTaxVaultFactoryV3.configDigest(creator, launchId, cfg, input, metadata)`.
 */
export function hashClankerTaxConfigV3(args: {
  verifyingContract: Address;
  message: ClankerTaxConfigMessage;
  launchMetadata: ClankerLaunchMetadata;
  chainId?: number;
}): Hex {
  return hashTypedData(buildClankerTaxConfigV3TypedData(args));
}
