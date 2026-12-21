import { type Address, encodeAbiParameters, type Hex, keccak256 } from 'viem';
import { SNOWBALL_TIER_IDS, type SnowballTier } from '../rules/snowball.js';
import { firstCreatedAddress, predictCloneAddress } from './clone-address.js';

/**
 * The clone implementation a `SnowballDropFactory` deploys in its constructor: the first contract the factory creates, so
 * the address of its CREATE nonce 1.
 */
export function snowballImplementation(factory: Address): Address {
  return firstCreatedAddress(factory);
}

/** `SnowballDropFactory._salt`: `keccak256(abi.encode(vault, uint256(tierId)))`. */
export function snowballSalt(vault: Address, tierId: number): Hex {
  return keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [vault, BigInt(tierId)]));
}

/**
 * The address of the drop clone of `(vault, tierId)`, deployed or not: CREATE2 from the factory over the EIP-1167 init code
 * of its implementation (OpenZeppelin `Clones.predictDeterministicAddress`). Mirrors `SnowballDropFactory.predict`.
 * `tierId` is 1 to 3. The implementation defaults to the one the factory deploys itself.
 */
export function snowballCloneAddress(
  factory: Address,
  vault: Address,
  tierId: number,
  implementation: Address = snowballImplementation(factory),
): Address {
  if (!Number.isInteger(tierId) || tierId < 1 || tierId > 3)
    throw new Error(`bad Snowball tier id ${tierId}`);
  return predictCloneAddress(factory, implementation, snowballSalt(vault, tierId));
}

/** The clone of `(vault, tier)` for a tier name. */
export function snowballCloneForTier(factory: Address, vault: Address, tier: SnowballTier): Address {
  return snowballCloneAddress(factory, vault, SNOWBALL_TIER_IDS[tier]);
}
