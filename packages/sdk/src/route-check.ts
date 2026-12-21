import {
  decodeV5Route,
  iVenueRegistryAbi,
  LAUNCH_DEV_BUY_SLIPPAGE_BPS,
  V5_SWAP_TYPE,
  type V5SwapDesc,
  type VenueKind,
  venueModule,
  venueOfOrdinal,
  venueRegistryAddress,
  WETH_BASE,
} from '@revvy/shared';
import {
  type Address,
  erc20Abi,
  type Hex,
  isAddressEqual,
  type PublicClient,
  parseAbi,
  zeroAddress,
} from 'viem';
import {
  BASE_CHAIN_ID,
  type CheckOptions,
  type CheckResult,
  checkPrepared,
  decodeLaunchCall,
  hasRoutedDevBuy,
} from './check.js';
import { type PreparedMismatch, PreparedTxMismatch } from './errors.js';
import type { PreparedLaunch } from './types.js';

/** What the on-chain check reads through: a viem public client on Base. */
export type DevBuyRouteClient = Pick<
  PublicClient,
  'getChainId' | 'readContract' | 'multicall' | 'simulateCalls'
>;

/**
 * How far below its own quote the API sets a non-ETH dev buy's minimum output (3%). It is fixed: the caller cannot loosen
 * it, only set a stricter floor of its own with `clankerV5.devBuyMinOut`.
 */
export const API_DEV_BUY_SLIPPAGE_BPS = LAUNCH_DEV_BUY_SLIPPAGE_BPS;
/**
 * How far the price may move against a dev buy between the API's quote and the SDK's simulation when the caller sets
 * nothing: 2%, so the minimum may sit at most 5% below what the launch buys on chain now.
 */
export const DEFAULT_DEV_BUY_PRICE_MOVE_BPS = 200;
/** The smallest price move the SDK accepts (1%): below it, almost every such dev buy would be refused. */
export const MIN_DEV_BUY_PRICE_MOVE_BPS = 100;
const MAX_DEV_BUY_PRICE_MOVE_BPS = 10_000 - API_DEV_BUY_SLIPPAGE_BPS;

/** Why a `devBuyPriceMoveBps` value is refused, or `null` when it can be used. */
export function devBuyPriceMoveError(bps: number): string | null {
  if (Number.isInteger(bps) && bps >= MIN_DEV_BUY_PRICE_MOVE_BPS && bps <= MAX_DEV_BUY_PRICE_MOVE_BPS)
    return null;
  return (
    `\`devBuyPriceMoveBps\` must be a whole number of bps from ${MIN_DEV_BUY_PRICE_MOVE_BPS} to ${MAX_DEV_BUY_PRICE_MOVE_BPS}. ` +
    `It is how far the price may move against the dev buy between the API's quote and the on-chain simulation, on top of ` +
    `the API's fixed ${API_DEV_BUY_SLIPPAGE_BPS / 100}% minimum; under ${MIN_DEV_BUY_PRICE_MOVE_BPS / 100}% almost every such dev buy is refused.`
  );
}

export interface OnChainCheckOptions extends CheckOptions {
  /** A Base public client the dev buy route and price are read through. Needed only for a dev buy on a non-ETH pair. */
  publicClient?: DevBuyRouteClient;
  /**
   * How far the price may move against a dev buy on a non-ETH pair between the API's quote and the on-chain simulation,
   * in bps, on top of the API's fixed 3% minimum: the minimum may sit up to 3% plus this below what the launch buys on
   * chain now. From 100 to 9700; 200 (a 5% bound) when not given. An ETH pair's minimum is exact.
   */
  devBuyPriceMoveBps?: number;
}

const poolFactoryAbi = parseAbi(['function factory() view returns (address)']);

class Unverified extends Error {}

/** The pool parameter a hop names for its venue: Aerodrome CL pools by tick spacing, the others by fee. */
const hopParam = (kind: VenueKind, hop: V5SwapDesc): number =>
  kind === 'aero-cl' ? hop.tickSpacing : hop.fee;

const sameDesc = (a: V5SwapDesc, b: V5SwapDesc): boolean =>
  a.swapType === b.swapType &&
  isAddressEqual(a.tokenIn, b.tokenIn) &&
  isAddressEqual(a.tokenOut, b.tokenOut) &&
  isAddressEqual(a.poolAddress, b.poolAddress) &&
  a.fee === b.fee &&
  a.tickSpacing === b.tickSpacing &&
  isAddressEqual(a.hooks, b.hooks) &&
  a.hookData.toLowerCase() === b.hookData.toLowerCase();

async function read<T>(what: string, op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch {
    // a provider's message can carry its URL (and key): name the read, never the error
    throw new Unverified(`could not read ${what} through the public client`);
  }
}

/**
 * Holds one outside hop of a dev buy route to Revvy's venue registry on chain: the pool's own factory is a factory the
 * registry trusts (a blocked one has no venue), the factory names this exact pool for the hop's two assets and parameter, and the
 * hop is encoded as that venue encodes it.
 */
async function assertTrustedHop(
  client: DevBuyRouteClient,
  registry: Address,
  hop: V5SwapDesc,
): Promise<void> {
  const pool = hop.poolAddress;
  if (isAddressEqual(pool, zeroAddress)) throw new Unverified('a hop names no pool');
  const factory = await read('a pool factory', () =>
    client.readContract({ address: pool, abi: poolFactoryAbi, functionName: 'factory' }),
  );
  // the registry answers no venue for a factory it never trusted or a PAUSER blocked
  const ordinal = await read('the venue registry', () =>
    client.readContract({
      address: registry,
      abi: iVenueRegistryAbi,
      functionName: 'venueOf',
      args: [factory],
    }),
  );
  const kind = venueOfOrdinal(Number(ordinal));
  if (kind === null) {
    throw new Unverified(
      `pool ${pool} belongs to factory ${factory}, which Revvy's venue registry does not trust`,
    );
  }
  const venue = venueModule(kind);
  const param = hopParam(kind, hop);
  const [listed] = await read('the pool factory', () =>
    venue.getPools(client, [{ factory, tokenA: hop.tokenIn, tokenB: hop.tokenOut, param }]),
  );
  if (!listed || !isAddressEqual(listed, pool)) {
    throw new Unverified(`pool ${pool} is not the pool its factory lists for this hop`);
  }
  const expected = venue.encodeHop({
    venue: kind,
    factory,
    pool,
    tokenIn: hop.tokenIn,
    tokenOut: hop.tokenOut,
    param,
  });
  if (!sameDesc(expected, hop))
    throw new Unverified(`the hop through pool ${pool} is not encoded as its venue is`);
}

/**
 * The route's shape: it starts at WETH, its hops connect, every hop but the last goes through an outside pool, and the
 * last one buys the new token with the launch's quote through Clanker's hook. Returns the outside hops and the token.
 */
function routeParts(route: Hex, quote: Address): { outside: V5SwapDesc[]; token: Address } {
  let hops: V5SwapDesc[];
  try {
    hops = decodeV5Route(route);
  } catch {
    throw new Unverified('the dev buy route cannot be decoded');
  }
  const last = hops[hops.length - 1];
  const first = hops[0];
  if (!first || !last || hops.length < 2) throw new Unverified('the dev buy route has no outside hop');
  if (!isAddressEqual(first.tokenIn, WETH_BASE))
    throw new Unverified('the dev buy route does not start at WETH');
  for (let i = 1; i < hops.length; i++) {
    if (!isAddressEqual((hops[i - 1] as V5SwapDesc).tokenOut, (hops[i] as V5SwapDesc).tokenIn)) {
      throw new Unverified('the dev buy route hops do not connect');
    }
  }
  if (
    last.swapType !== V5_SWAP_TYPE.uniswapV4 ||
    !isAddressEqual(last.tokenIn, quote) ||
    !isAddressEqual(last.poolAddress, zeroAddress)
  ) {
    throw new Unverified(
      'the dev buy route does not end with the quote buying the new token in its own pool',
    );
  }
  const outside = hops.slice(0, -1);
  if (outside.some((h) => h.swapType === V5_SWAP_TYPE.uniswapV4)) {
    throw new Unverified('the dev buy route has an outside Uniswap v4 hop');
  }
  return { outside, token: last.tokenOut };
}

/**
 * What the launch buys right now: the whole launch transaction simulated on chain from the creator (with enough ETH),
 * then the creator's balance of the new token.
 */
async function simulatedDevBuyOut(
  client: DevBuyRouteClient,
  prepared: PreparedLaunch,
  token: Address,
): Promise<bigint> {
  const creator = prepared.tx.from as Address;
  const value = BigInt(prepared.tx.value);
  let results: readonly { status: string; result?: unknown }[];
  try {
    ({ results } = await client.simulateCalls({
      account: creator,
      calls: [
        { to: prepared.tx.to as Address, data: prepared.tx.data as Hex, value },
        { to: token, abi: erc20Abi, functionName: 'balanceOf', args: [creator] },
      ],
      stateOverrides: [{ address: creator, balance: value + 10n ** 18n }],
    }));
  } catch {
    throw new Unverified(
      'could not simulate the launch through the public client (it needs eth_simulateV1), so the dev buy has no price to hold its minimum to',
    );
  }
  const [launch, balance] = results;
  if (launch?.status !== 'success' || balance?.status !== 'success' || typeof balance.result !== 'bigint') {
    throw new Unverified('the launch fails when simulated on chain now');
  }
  if (balance.result <= 0n) throw new Unverified('the simulated launch buys no tokens');
  return balance.result;
}

/**
 * `checkPreparedLaunch` plus what only the chain can tell, for a dev buy on a pair other than ETH (its outside pools are
 * chosen by the API): every outside pool is one Revvy's on-chain venue registry trusts (address from the deployment
 * record, read through `publicClient`), and the dev buy's minimum output is at most the API's fixed 3% plus
 * `devBuyPriceMoveBps` (2% when not given) below what the launch buys when simulated on chain now. Anything it cannot verify is refused (`dev-buy-route` or `dev-buy`). A trusted
 * pool may still be shallow: set `clankerV5.devBuyMinOut` in the input for a floor of your own. Launches without such a
 * dev buy need no client and read nothing.
 */
export async function checkPreparedLaunchOnChain(
  prepared: PreparedLaunch,
  options: OnChainCheckOptions = {},
): Promise<CheckResult> {
  const local = checkPrepared(prepared, options, true);
  const call = decodeLaunchCall(prepared.tx.data as Hex);
  if (!call || !hasRoutedDevBuy(call)) return local;
  const mismatches: PreparedMismatch[] = local.ok ? [] : [...local.mismatches];
  const refuse = (reason: PreparedMismatch['reason'], message: string): CheckResult => {
    mismatches.push({ reason, message });
    return { ok: false, mismatches };
  };
  const priceMoveBps = options.devBuyPriceMoveBps ?? DEFAULT_DEV_BUY_PRICE_MOVE_BPS;
  const invalid = devBuyPriceMoveError(priceMoveBps);
  if (invalid !== null) return refuse('dev-buy', invalid);
  const slippageBps = API_DEV_BUY_SLIPPAGE_BPS + priceMoveBps;
  if (call.shape === 'v1') {
    return refuse(
      'dev-buy-route',
      "A dev buy on a pair other than ETH through the original factory is not signed: its price is held only to the API's own quote.",
    );
  }
  const client = options.publicClient;
  if (!client) {
    return refuse(
      'dev-buy-route',
      'A dev buy on a pair other than ETH needs a Base public client (`publicClient`) to check its route and price on chain. Pass one, or launch without a dev buy.',
    );
  }
  const registry = venueRegistryAddress(
    BASE_CHAIN_ID,
    options.deployments as Parameters<typeof venueRegistryAddress>[1],
  );
  if (!registry)
    return refuse('dev-buy-route', 'The deployment record names no venue registry to check the route with.');
  try {
    const chainId = await read('the chain id', () => client.getChainId());
    if (chainId !== BASE_CHAIN_ID) throw new Unverified(`the public client is on chain ${chainId}, not Base`);
    const { outside, token } = routeParts(call.devBuyRoute, call.quote);
    for (const hop of outside) await assertTrustedHop(client, registry, hop);
    const out = await simulatedDevBuyOut(client, prepared, token);
    const floor = (out * BigInt(10_000 - slippageBps)) / 10_000n;
    if (call.devBuyMinOut < floor) {
      return refuse(
        'dev-buy',
        `The dev buy's minimum output (${call.devBuyMinOut}) is more than ${slippageBps / 100}% below what it buys on chain now (${out}): the API's ${API_DEV_BUY_SLIPPAGE_BPS / 100}% minimum plus a ${priceMoveBps / 100}% price move (\`devBuyPriceMoveBps\`).`,
      );
    }
  } catch (e) {
    if (e instanceof Unverified)
      return refuse('dev-buy-route', `The dev buy route cannot be verified: ${e.message}.`);
    throw e;
  }
  return mismatches.length === 0 ? { ok: true } : { ok: false, mismatches };
}

/** `checkPreparedLaunchOnChain`, throwing `PreparedTxMismatch` when anything differs or cannot be verified. */
export async function assertPreparedLaunchOnChain(
  prepared: PreparedLaunch,
  options: OnChainCheckOptions = {},
): Promise<void> {
  const result = await checkPreparedLaunchOnChain(prepared, options);
  if (!result.ok) throw new PreparedTxMismatch(result.mismatches, { launchId: prepared.id });
}
