import type { LaunchInput } from '@tryrevvy/sdk';
import { parseEther } from 'viem';
import { z } from 'zod';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const WHOLE = /^\d+$/;
const ETH = /^\d+(\.\d{1,18})?$/;

const address = (what: string) => z.string().regex(ADDRESS, `${what} must be a 0x address`);
const eth = (what: string) =>
  z
    .string()
    .regex(ETH, `${what} must be an ETH amount written as a decimal, such as "0.001"`)
    .describe(`${what} in ETH, as a decimal string (for example "0.001")`);

const PRESET_IDS = [
  'holder-lottery',
  'multi-raffle',
  'diamond',
  'diamond-strict',
  'whale-club',
  'flat-dividend',
  'shrimp-fund',
  'jeet-jail',
  'midcurve',
  'whale-tax',
  'gas-money',
  'nft-dividend',
  'nft-raffle',
  'yap',
] as const;

const mention = z.enum(['ticker', 'contract', 'handle']);

const programsSchema = z
  .object({
    presets: z
      .array(
        z.object({
          id: z.enum(PRESET_IDS).describe('a preset id that list_programs offers'),
          params: z
            .object({
              bps: z
                .number()
                .int()
                .optional()
                .describe("the program's share of the programs pool, in basis points"),
              nft: z
                .object({
                  chain: z.literal('base'),
                  collection: address('nft.collection'),
                  startAfterDays: z.number().int().optional(),
                  minNftCount: z.number().int().optional(),
                  minHoldHours: z.number().int().optional(),
                })
                .optional(),
              everyHours: z.number().int().optional(),
              roundHours: z
                .union([z.literal(1), z.literal(2), z.literal(4), z.literal(6), z.literal(12), z.literal(24)])
                .optional(),
              gates: z
                .object({
                  holdTokens: z.number().optional(),
                  accountAgeDays: z.number().int().optional(),
                  followers: z.number().int().optional(),
                })
                .optional(),
              mentions: z.tuple([mention], mention).optional(),
            })
            .optional(),
        }),
      )
      .max(4),
    security: z.object({ repoUrl: z.string() }).optional(),
    snowball: z.object({ shareBps: z.number().int(), tier: z.enum(['d005', 'd01', 'd05']) }).optional(),
    cadence: z.enum(['daily', 'weekly']).optional(),
  })
  .describe('Reward programs (see list_programs). Leave out for a launch without programs.');

/** `prepare_launch` arguments: the Launch API body, with ETH amounts written as decimals for the human to read. */
export const prepareLaunchArgs = z.object({
  creator: address('creator')
    .optional()
    .describe(
      'The wallet that signs the launch and owns the token. With the local signer it is the signer address (the default); otherwise the address of the wallet that will sign.',
    ),
  token: z.object({
    name: z.string().min(1).describe('token name (up to 32 characters), for example "Dev Test A"'),
    symbol: z.string().min(1).describe('ticker (up to 12 characters), for example "DTA"'),
    imageId: z.string().min(1).describe('the imageId upload_image returned'),
    description: z.string().optional(),
    socials: z
      .object({
        website: z.string().optional(),
        x: z.string().optional(),
        farcaster: z.string().optional(),
        telegram: z.string().optional(),
      })
      .optional(),
  }),
  imageUrl: z
    .string()
    .optional()
    .describe(
      'The url upload_image returned. Needed only when the image was uploaded before this server started.',
    ),
  clankerV5: z
    .object({
      quote: z
        .string()
        .optional()
        .describe('the pair: a symbol or asset address from list_pairs (ETH by default)'),
      devBuyEth: eth('the dev buy (ETH-paired launches only)').optional(),
      devBuyMinOut: z
        .string()
        .regex(WHOLE, 'devBuyMinOut must be a whole number of base units')
        .optional()
        .describe('the least the dev buy may receive, in base units of the token'),
    })
    // strict: a field this tool does not take (starting credits: key launches have no mind) is refused, not dropped
    .strict()
    .optional(),
  config: z
    .object({
      treasuryBps: z.number().int().optional(),
      creatorBps: z.number().int().optional(),
      treasuryTo: address('treasuryTo').optional().describe('the wallet the treasury share is paid to'),
      fallback: z.enum(['burn', 'creator']).optional(),
    })
    .optional()
    .describe('The fee split in basis points (launches through the API have no mind share).'),
  params: z
    .object({
      buyTaxBps: z.number().int().optional(),
      sellTaxBps: z.number().int().optional(),
      burnShareBps: z.number().int().optional(),
      dividendShareBps: z.number().int().optional(),
      minHoldingTokens: z.number().optional(),
      antiSnipe: z.boolean().optional(),
    })
    .optional(),
  programs: programsSchema.optional(),
});

export type PrepareLaunchArgs = z.infer<typeof prepareLaunchArgs>;

/** The decimal ETH amount in wei, or `undefined` when it was not given. */
export function ethToWei(amount: string | undefined): string | undefined {
  return amount === undefined ? undefined : parseEther(amount).toString();
}

/** The Launch API body for `args`, prepared for `creator`. Fields that were not given are left out. */
export function toLaunchInput(args: PrepareLaunchArgs, creator: string): LaunchInput {
  const v5 = args.clankerV5;
  const devBuyWei = ethToWei(v5?.devBuyEth);
  const clankerV5: NonNullable<LaunchInput['clankerV5']> = {
    ...(v5?.quote !== undefined ? { quote: v5.quote } : {}),
    ...(devBuyWei !== undefined ? { devBuyWei } : {}),
    ...(v5?.devBuyMinOut !== undefined ? { devBuyMinOut: v5.devBuyMinOut } : {}),
  };
  return {
    creator,
    token: args.token,
    ...(Object.keys(clankerV5).length > 0 ? { clankerV5 } : {}),
    ...(args.config !== undefined ? { config: args.config } : {}),
    ...(args.params !== undefined ? { params: args.params } : {}),
    ...(args.programs !== undefined ? { programs: args.programs } : {}),
  };
}
