import { type Address, type Hex, hashDomain, hashTypedData, keccak256, stringToBytes } from 'viem';
import { CHAIN_ID } from '../constants/chain.js';
import type { FallbackKind } from '../types/config.js';

/** `ConfigHashLib` / `RevvyVaultFactory` EIP-712 domain: name "Revvy", version "1", verifying contract = the factory. */
export const REVVY_EIP712_NAME = 'Revvy';
export const REVVY_EIP712_VERSION = '1';

export const revvyConfigTypes = {
  RevvyConfig: [
    { name: 'creator', type: 'address' },
    { name: 'launchId', type: 'bytes32' },
    { name: 'mindBps', type: 'uint16' },
    { name: 'treasuryBps', type: 'uint16' },
    { name: 'creatorBps', type: 'uint16' },
    { name: 'fallbackKind', type: 'uint8' },
    { name: 'treasuryTo', type: 'address' },
    { name: 'paramsHash', type: 'bytes32' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export const REVVY_CONFIG_TYPEHASH: Hex = keccak256(
  stringToBytes(
    'RevvyConfig(address creator,bytes32 launchId,uint16 mindBps,uint16 treasuryBps,uint16 creatorBps,uint8 fallbackKind,address treasuryTo,bytes32 paramsHash,uint256 deadline)',
  ),
);

export interface RevvyConfigMessage {
  creator: Address;
  launchId: Hex;
  mindBps: number;
  treasuryBps: number;
  creatorBps: number;
  fallbackKind: FallbackKind;
  treasuryTo: Address;
  paramsHash: Hex;
  /** The o1 launch deadline (unix seconds) of the launch tx. */
  deadline: bigint;
}

export function revvyDomain(verifyingContract: Address, chainId: number = CHAIN_ID) {
  return { name: REVVY_EIP712_NAME, version: REVVY_EIP712_VERSION, chainId, verifyingContract } as const;
}

export function revvyDomainSeparator(verifyingContract: Address, chainId: number = CHAIN_ID): Hex {
  return hashDomain({
    domain: { ...revvyDomain(verifyingContract, chainId), chainId: BigInt(chainId) },
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
    },
  });
}

export function buildRevvyConfigTypedData(args: {
  verifyingContract: Address;
  message: RevvyConfigMessage;
  chainId?: number;
}) {
  return {
    domain: revvyDomain(args.verifyingContract, args.chainId ?? CHAIN_ID),
    types: revvyConfigTypes,
    primaryType: 'RevvyConfig' as const,
    message: args.message,
  };
}

/**
 * `configHash = _hashTypedDataV4(RevvyConfig)` as stored in the vault and emitted in `VaultCreated`. Equals
 * `RevvyVaultFactory.configDigest(creator, launchId, cfg, deadline)`.
 */
export function hashRevvyConfig(args: {
  verifyingContract: Address;
  message: RevvyConfigMessage;
  chainId?: number;
}): Hex {
  return hashTypedData(buildRevvyConfigTypedData(args));
}
