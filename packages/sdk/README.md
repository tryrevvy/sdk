# @tryrevvy/sdk

Launch Clanker v5 tokens through Revvy from code. The SDK prepares a launch with your Launch API key, checks the prepared
transaction on your machine, sends it from the creator's own wallet with Revvy's Builder Code attribution, reports it and
waits until the token is live. Revvy never holds or signs with a wallet: the creator's wallet signs every launch.

- TypeScript, ESM and CommonJS, types included.
- One peer dependency: [`viem`](https://viem.sh) 2.45 or newer. Nothing else is installed.
- Node 20 or newer (it uses the global `fetch`, `FormData` and `crypto.randomUUID`).

```bash
npm install @tryrevvy/sdk viem
```

Keep the API key on a server or in your bot's environment. Never ship it to a browser.

## Quick start

```ts
import { readFile } from 'node:fs/promises';
import { localFeeSummary, Revvy } from '@tryrevvy/sdk';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';

const revvy = new Revvy(); // reads REVVY_API_KEY
const wallet = createWalletClient({
  account: privateKeyToAccount(process.env.CREATOR_KEY as `0x${string}`),
  chain: base,
  transport: http(),
});

const { imageId } = await revvy.uploadImage(await readFile('./token.png'));
const { prepared, sent, result } = await revvy.launch(
  {
    token: { name: 'Dev Test A', symbol: 'DTA', imageId, description: 'A test token.' },
    clankerV5: { quote: 'ETH', devBuyWei: '1000000000000000' },
  },
  wallet,
);

console.log(localFeeSummary(prepared).text); // who receives the token's fees, read from the checked transaction
console.log(sent.hash, result.status); // 'live', 'failed', 'expired' or 'pending'
```

`launch()` runs every step. Use the steps yourself when you need to show the creator something before they sign:

```ts
const prepared = await revvy.prepare({
  creator: wallet.account.address,
  token: { name: 'Dev Test A', symbol: 'DTA', imageId },
});
// show prepared.feeSummary.text and prepared.tx.value to the creator, then:
const sent = await revvy.send(prepared, wallet);
await revvy.submitted(sent.id, sent.hash);
const result = await revvy.wait(sent.id);
```

## API

| Method | What it does |
| --- | --- |
| `new Revvy({ apiKey?, baseUrl?, fetch?, mediaUrl?, retries?, maxRetryDelayMs?, publicClient?, devBuyPriceMoveBps? })` | `apiKey` defaults to `REVVY_API_KEY`; `baseUrl` to `https://api.revvypad.fun/v1` (https only; plain http only for `localhost` and `127.0.0.1`); `publicClient` is a Base public client for dev buys on pairs other than ETH; `devBuyPriceMoveBps` is the price move such a dev buy may take (below) |
| `quotes({ q?, kind? })` | The pairs a launch can use right now |
| `programs()` | The reward programs a launch may pick right now |
| `uploadImage(blob \| bytes \| url)` | Uploads a PNG, JPG, WebP or GIF up to 2 MB; returns `imageId`. A URL is downloaded first, without your key |
| `prepare(input, { idempotencyKey?, maxSpendWei?, imageUrl? })` | Prepares and checks a launch for `input.creator`; returns the transaction, `feeSummary` and the deadline |
| `send(prepared, walletClient)` | Checks the launch against the wallet's account and sends it |
| `submitted(id, hash)` | Reports the transaction hash |
| `wait(id, { timeoutMs? })` | Follows the launch until it is live, failed or expired |
| `status(id)` | The launch's current status |
| `cancel(id)` | Cancels a launch nothing was sent for |
| `token(address)` | A launched token's details |
| `launch(input, walletClient, options?)` | Every step; `creator` defaults to the wallet's account |

The launch input is the Launch API body: `creator`, `token` (`name`, `symbol`, `imageId`, optional `description` and
`socials`), `clankerV5` (`quote`, `devBuyWei`, optional `devBuyMinOut`), and optional `config` (fee split, `treasuryTo`), `params` (tax) and
`programs`. Launches made with a key have no mind, so they take no mind share and no starting credits: the SDK refuses
`clankerV5.startingCreditsWei` (`MIND_NOT_AVAILABLE`) before any request.

## The check before signing

Before any wallet opens, the SDK decodes the prepared transaction and refuses it (`PreparedTxMismatch`, and the launch
is cancelled) unless:

- the call carries your token name, symbol, picture, description and links (the v3 factory's picture and metadata
  fields, and on every factory the token's metadata document `contractURI` points to, rebuilt here), the 1,000,000,000
  token supply, anti-snipe as asked, pair, dev buy and at least your own `devBuyMinOut`, fee split, treasury recipient,
  programs and tax;
- it targets a Revvy launch factory **bundled with this SDK version** (never an address from the API), on Base (8453);
- it is sent from the creator (`tx.from`), which must be the wallet's account;
- its value is the cost breakdown's total and at most `maxSpendWei` (by default: the dev buy plus the largest launch fee
  the vault accepts, 0.001 ETH);
- its deadline is still ahead;
- its attribution suffix carries Revvy's Builder Code first.

The SDK needs to know the token's picture for this: upload it with the same client, or pass `imageUrl` to `prepare()`.

**Dev buys on pairs other than ETH.** Such a dev buy swaps ETH through outside pools the API chose before it buys your
token, so the SDK checks it on chain through the `publicClient` you pass to `new Revvy()`:

- every outside pool belongs to a pool factory Revvy's on-chain venue registry trusts (the registry address comes from
  the bundled deployment record), is the pool that factory lists for the hop, and is encoded as its venue is;
- the launch is simulated on chain (`eth_simulateV1`), and its dev buy minimum may sit at most 3% plus
  `devBuyPriceMoveBps` below what it buys now. The API always sets that minimum 3% below its own quote, and you cannot
  change it; `devBuyPriceMoveBps` is how far the price may move against the dev buy between that quote and the
  simulation. It is 200 (2%, a 5% bound in all) when not given, and must be from 100 to 9700: `new Revvy()` throws
  `VALIDATION_FAILED` for anything else, because under 1% almost every such dev buy would be refused. For a tighter
  price, set your own floor in `clankerV5.devBuyMinOut`.

Without a public client, or when any of this cannot be read or does not hold, the launch is refused (`dev-buy-route` or
`dev-buy` in `mismatches`) and cancelled. Dev buys on ETH, and launches without a dev buy, read nothing on chain.

What this proves, and what it does not: the outside pools come from factories the venue registry trusts, and the minimum
is within the bound of an on-chain simulation of those same pools. It does not protect against a thin pool. Anyone can
make a shallow pool on a trusted factory, and the simulation then prices the dev buy against that pool too. Keep dev
buys on pairs other than ETH small, or set `clankerV5.devBuyMinOut` from a price you trust.

When Revvy moves to a new launch factory, older SDK versions refuse launches with a message saying to update
`@tryrevvy/sdk`. `checkPreparedLaunchOnChain(prepared, { account, publicClient })` runs the same check on its own, for
example before you hand `prepared.tx` to another wallet (`checkPreparedLaunch` is the part that reads nothing, and refuses
a dev buy on a pair other than ETH). `localFeeSummary(prepared)` builds the fee summary to show the creator from the
checked call instead of the API's text. `trustedLaunchFactories()` lists the bundled factories.

## Attribution

Every launch carries one ERC-8021 suffix with Revvy's Builder Code and your project's code. The SDK picks the path the
wallet supports, never both:

- a wallet whose `wallet_getCapabilities` reports `dataSuffix` on Base (smart wallets) gets `wallet_sendCalls` with the
  suffix as the `dataSuffix` capability; the SDK waits for the bundle and reports the **transaction hash** from its receipt;
- any other wallet (a local account, a wallet without the capability) sends one plain transaction whose data is
  `tx.dataWithSuffix`.

`readAttributionCodes(data)` reads the codes back from calldata.

## Errors

Every failure is a `RevvyError` with `code`, `message`, `status`, `requestId`, `retryAfterSeconds`, `details` and
`advice` (what to do next). The SDK retries short rate limits, server errors and dropped connections with backoff and the
same `Idempotency-Key`, so a retry never prepares a second launch; it also waits out a request the API is still
processing. A wait longer than `maxRetryDelayMs` (a used-up daily quota) is not sat out: the error comes back with
`retryAfterSeconds`.

The SDK never prepares again while a launch it prepared for the same creator may still be pending or confirming, and
`submitted()` refuses a hash that is not this launch sent from the creator wallet (`CREATOR_MISMATCH`) or that reverted
(`TX_REVERTED`); Revvy does not store it and keeps waiting for the launch's own transaction until it expires, 10 minutes after its
deadline, so report the right hash or keep following the launch, and never prepare it again before then. While another report of the same launch is
being checked (409 with `retryAfterSeconds`), `submitted()` asks again with a growing wait. `launch()` returns such a
refusal as `reportError` and keeps following the launch.

`wait()` returns `{ status: 'pending' }` when its timeout (10 minutes by default) runs out instead of throwing: the
launch may still go live, so follow it with `wait()` again rather than launching twice.

Your API key is kept in a private field and never appears in an error, a log line or `JSON.stringify(revvy)`.

## Canaries and fork tests

The `deployments` option replaces the bundled deployment record for one client, for a canary or a fork stack you deployed
yourself. It is your trust root: never build it from an API answer.

## Licence

Apache-2.0. See [LICENSE](./LICENSE).
