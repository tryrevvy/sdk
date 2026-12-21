import type { Account, Chain, Hex, Transport, WalletClient } from 'viem';
import { getCapabilities, sendCalls, sendTransaction, waitForCallsStatus } from 'viem/actions';
import { BASE_CHAIN_ID } from './check.js';
import { RevvyError } from './errors.js';
import type { PreparedLaunch, SendPath } from './types.js';

/** Any viem wallet client with an account: a local account (private key, mnemonic) or a connected wallet. */
export type LaunchWallet = WalletClient<Transport, Chain | undefined, Account | undefined>;

export interface SendOptions {
  /** How long to wait for a `sendCalls` bundle to land before giving up on its hash (ms, default 2 minutes). */
  callsTimeoutMs?: number;
}

const DEFAULT_CALLS_TIMEOUT_MS = 120_000;

/**
 * Whether the wallet appends an ERC-8021 suffix itself (`wallet_getCapabilities` reports `dataSuffix` on Base). A local
 * account signs plain transactions and has no capabilities; a wallet that cannot answer is treated as having none.
 */
export async function supportsDataSuffix(wallet: LaunchWallet, account: Account): Promise<boolean> {
  if (account.type === 'local') return false;
  try {
    const capabilities = (await getCapabilities(wallet, { account, chainId: BASE_CHAIN_ID })) as
      | { dataSuffix?: { supported?: unknown } }
      | undefined;
    return capabilities?.dataSuffix?.supported === true;
  } catch {
    return false;
  }
}

/** The wallet refused to sign (EIP-1193 4001, or viem's user-rejection error). */
export function isUserRejection(e: unknown): boolean {
  for (let err: unknown = e, depth = 0; err && depth < 8; depth++) {
    const x = err as { code?: unknown; name?: unknown; cause?: unknown };
    if (x.code === 4001 || x.name === 'UserRejectedRequestError') return true;
    err = x.cause;
  }
  return false;
}

/**
 * Sends a checked launch from `account` with the right attribution path: a wallet that reports the `dataSuffix`
 * capability gets `wallet_sendCalls` with the suffix as a capability (smart wallets put it at the end of the user operation
 * where Base reads it) and the transaction hash is read from the bundle's receipt; any other wallet sends `data` followed
 * by the suffix as one plain transaction. Never both.
 */
export async function sendLaunchTransaction(
  prepared: PreparedLaunch,
  wallet: LaunchWallet,
  account: Account,
  options: SendOptions = {},
): Promise<{ hash: Hex; via: SendPath }> {
  const { tx } = prepared;
  const chain = wallet.chain;
  if (!chain || chain.id !== BASE_CHAIN_ID) {
    throw new RevvyError({
      code: 'WRONG_NETWORK',
      message: `The wallet client is on chain ${chain?.id ?? 'unknown'}; launches are on Base (${BASE_CHAIN_ID}).`,
    });
  }
  const to = tx.to as Hex;
  const value = BigInt(tx.value);
  if (await supportsDataSuffix(wallet, account)) {
    const { id } = await sendCalls(wallet, {
      account,
      chain,
      calls: [{ to, data: tx.data as Hex, value }],
      capabilities: { dataSuffix: { value: tx.dataSuffix as Hex, optional: true } },
    });
    let status: Awaited<ReturnType<typeof waitForCallsStatus>>;
    try {
      status = await waitForCallsStatus(wallet, {
        id,
        timeout: options.callsTimeoutMs ?? DEFAULT_CALLS_TIMEOUT_MS,
        throwOnFailure: false,
      });
    } catch (e) {
      throw new RevvyError({
        code: 'SEND_PENDING',
        message: 'The wallet took the launch but no transaction hash came back in time.',
        details: { launchId: prepared.id, callsId: id },
        cause: e,
      });
    }
    const hash = status.receipts?.find((r) => typeof r.transactionHash === 'string')?.transactionHash;
    if (!hash) {
      throw new RevvyError({
        code: 'SEND_FAILED',
        message: `The wallet reported the launch as ${status.status ?? 'unknown'} without a transaction.`,
        details: { launchId: prepared.id, callsId: id },
      });
    }
    return { hash, via: 'sendCalls' };
  }
  // the suffix is passed as the action's own `dataSuffix` so a client-level one cannot be appended a second time; the
  // bytes sent are `tx.dataWithSuffix`, which the local check held to `data` followed by `dataSuffix`
  const hash = await sendTransaction(wallet, {
    account,
    chain,
    to,
    data: tx.data as Hex,
    dataSuffix: tx.dataSuffix as Hex,
    value,
    ...(tx.gas !== undefined ? { gas: BigInt(tx.gas) } : {}),
  });
  return { hash, via: 'transaction' };
}
