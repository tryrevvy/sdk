import {
  type Address,
  concatHex,
  getAddress,
  getContractAddress,
  getCreate2Address,
  type Hex,
  keccak256,
} from 'viem';

const CLONE_PREFIX = '0x3d602d80600a3d3981f3363d3d373d3d3d363d73' as const;
const CLONE_SUFFIX = '0x5af43d82803e903d91602b57fd5bf3' as const;

/**
 * The implementation a clone factory deploys in its own constructor: the first contract it creates, so the address of
 * its CREATE nonce 1.
 */
export function firstCreatedAddress(factory: Address): Address {
  return getContractAddress({ from: factory, nonce: 1n });
}

/**
 * The address of an EIP-1167 clone of `implementation` deployed by `factory` with CREATE2 `salt`, deployed or not
 * (OpenZeppelin `Clones.predictDeterministicAddress`).
 */
export function predictCloneAddress(factory: Address, implementation: Address, salt: Hex): Address {
  const initCode = concatHex([CLONE_PREFIX, implementation, CLONE_SUFFIX]);
  return getAddress(getCreate2Address({ from: factory, salt, bytecodeHash: keccak256(initCode) }));
}
