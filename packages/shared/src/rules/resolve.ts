import { z } from 'zod';
import { securityRepoUrlSchema } from '../api/security.js';
import { TOTAL_BPS } from '../constants/defaults.js';
import {
  ALL_PRESET_IDS,
  ALL_PRESETS,
  isNftPresetId,
  isYapPresetId,
  type KnownPresetId,
  PRESETS,
  type PresetId,
  SECURITY_PRESET_IDS,
  YAP_PRESET_IDS,
} from './presets.js';
import {
  type Branch,
  MAX_EVERY_HOURS,
  MAX_NFT_COUNT_FLOOR,
  MAX_REWARD_BRANCHES_V4,
  MAX_START_AFTER_DAYS,
  MIN_HOLD_HOURS_FLOOR,
  NFT_CHAINS,
  type RuleSet,
  type RuleSetV3,
  ruleSetV1Schema,
  ruleSetV2Schema,
  ruleSetV3Schema,
} from './schema.js';
import { SNOWBALL_PRESET_IDS, snowballPickSchema } from './snowball.js';
import { YAP_RULE_SET, yapParamsSchema } from './yap.js';

/** The collection a creator points an NFT preset at, with optional floors; defaults are written into the rule set. */
const nftParamsSchema = z.strictObject({
  chain: z.enum(NFT_CHAINS),
  collection: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, 'collection must be a 0x address')
    .transform((a) => a.toLowerCase()),
  startAfterDays: z.number().int().min(0).max(MAX_START_AFTER_DAYS).optional(),
  minNftCount: z.number().int().min(1).max(MAX_NFT_COUNT_FLOOR).optional(),
  minHoldHours: z.number().int().min(MIN_HOLD_HOURS_FLOOR).max(720).optional(),
});
export type NftParams = z.output<typeof nftParamsSchema>;

/** The presets a launch lists in `programs.presets`: the library and Yap. Security is asked for with `programs.security`. */
const PICKABLE_PRESET_IDS = [...ALL_PRESET_IDS, ...YAP_PRESET_IDS] as const;

/**
 * One preset a creator picked; `params.bps` is its share of the programs (all or none of the picks set it; the Security
 * scan takes its own share of the fees and is not part of it), an NFT preset carries `params.nft`, and `params.everyHours`
 * is the period the creator chose (one of the preset's allowed periods).
 */
const presetPickSchema = z.strictObject({
  id: z.enum(PICKABLE_PRESET_IDS),
  params: z
    .strictObject({
      bps: z.number().int().min(1).max(TOTAL_BPS).optional(),
      nft: nftParamsSchema.optional(),
      everyHours: z.number().int().min(1).max(MAX_EVERY_HOURS).optional(),
      ...yapParamsSchema.shape,
    })
    .optional(),
});

/** The Security scan of a launch: the public GitHub repository Aeon reviews. */
export const securityPickSchema = z.strictObject({ repoUrl: securityRepoUrlSchema });
export type SecurityPick = z.infer<typeof securityPickSchema>;

/**
 * The programs of a launch (`programs` in POST /launches): up to three reward presets that split the TREASURY line, a Yap
 * program, and the Security scan. The Security scan may be the only program (`presets: []`); an empty list without it is refused. Without a schedule, a security scan or a mix with Yap, they run on one cadence (without
 * `cadence` the slowest among the picks is used); with any of those, each program runs on its own schedule.
 */
export const programsInputSchema = z
  .strictObject({
    // no reward program is a launch with the Security scan alone (checked below)
    presets: z.array(presetPickSchema).max(MAX_REWARD_BRANCHES_V4 + 1),
    security: securityPickSchema.optional(),
    /** Snowball: a share of the programs' part and what each recipient is paid. Its branch pays the drop clone of the vault. */
    snowball: snowballPickSchema.optional(),
    cadence: z.enum(['daily', 'weekly']).optional(),
  })
  .superRefine((p, ctx) => {
    if (p.presets.length === 0 && p.security === undefined && p.snowball === undefined) {
      ctx.addIssue({ code: 'custom', path: ['presets'], message: 'Pick at least one program.' });
    }
    if (p.snowball !== undefined) {
      const rewards = p.presets.length > 0;
      if (p.snowball.shareBps === TOTAL_BPS && rewards) {
        ctx.addIssue({
          code: 'custom',
          path: ['snowball', 'shareBps'],
          message: 'With all of the programs going to Snowball, no other program can be picked.',
        });
      } else if (p.snowball.shareBps < TOTAL_BPS && !rewards) {
        ctx.addIssue({
          code: 'custom',
          path: ['snowball', 'shareBps'],
          message: 'Snowball without another program takes all of the programs.',
        });
      }
    }
    if (p.presets.filter((x) => !isYapPresetId(x.id)).length > MAX_REWARD_BRANCHES_V4) {
      ctx.addIssue({
        code: 'custom',
        path: ['presets'],
        message: `Pick at most ${MAX_REWARD_BRANCHES_V4} reward programs.`,
      });
    }
    const ids = new Set<string>();
    p.presets.forEach((pick, i) => {
      if (ids.has(pick.id)) {
        ctx.addIssue({ code: 'custom', path: ['presets', i, 'id'], message: `${pick.id} is picked twice.` });
      }
      ids.add(pick.id);
      const yapKeys = (['roundHours', 'gates', 'mentions'] as const).filter(
        (k) => pick.params?.[k] !== undefined,
      );
      if (!isYapPresetId(pick.id) && yapKeys.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['presets', i, 'params', yapKeys[0] as string],
          message: `${pick.id} does not take Yap settings.`,
        });
      }
      const every = pick.params?.everyHours;
      if (every !== undefined) {
        if (isYapPresetId(pick.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['presets', i, 'params', 'everyHours'],
            message: 'A Yap round is set with roundHours.',
          });
        } else if (!ALL_PRESETS[pick.id].everyHours.allowed.includes(every)) {
          ctx.addIssue({
            code: 'custom',
            path: ['presets', i, 'params', 'everyHours'],
            message: `${pick.id} pays every ${ALL_PRESETS[pick.id].everyHours.allowed.join(', ')} hours.`,
          });
        }
      }
      const nft = pick.params?.nft;
      if (isNftPresetId(pick.id) && nft === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['presets', i, 'params', 'nft'],
          message: `${pick.id} needs the NFT collection.`,
        });
      } else if (!isNftPresetId(pick.id) && nft !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['presets', i, 'params', 'nft'],
          message: `${pick.id} does not take an NFT collection.`,
        });
      }
    });
    const given = p.presets.filter((x) => x.params?.bps !== undefined).length;
    if (given !== 0 && given !== p.presets.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['presets'],
        message: 'Give a share to every preset or to none.',
      });
    } else if (given === p.presets.length && given > 0) {
      const sum = p.presets.reduce((a, x) => a + (x.params?.bps ?? 0), 0);
      if (sum !== TOTAL_BPS) {
        ctx.addIssue({ code: 'custom', path: ['presets'], message: `Shares must sum to ${TOTAL_BPS} bps.` });
      }
    }
  });
export type ProgramsInput = z.input<typeof programsInputSchema>;
export type ProgramsConfig = z.output<typeof programsInputSchema>;

/** Equal shares in bps; the remainder goes to the first branches, one bps each. */
function equalShares(n: number): number[] {
  const base = Math.floor(TOTAL_BPS / n);
  const rest = TOTAL_BPS - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}

/**
 * The rule set of a `programs` block: each preset's branch with its share, on one cadence. Pure and deterministic; the
 * result is validated by the schema, so a combination it forbids (two draws) throws here. Without an NFT pick this is
 * exactly the schema 1 rule set; with one it is schema 2 and token branches carry `source: token`. Availability
 * (enabled presets, launchpad) is the caller's business.
 */
export function buildRuleSet(input: ProgramsConfig): RuleSet {
  if (input.presets.some((p) => isYapPresetId(p.id))) {
    throw new Error('Yap is built with buildYapRuleSet.');
  }
  if (needsRuleSetV4(input)) throw new Error('These programs are built with buildRuleSetV4.');
  const picks = input.presets.map((p) => ({ ...p, preset: PRESETS[p.id as PresetId] }));
  const shares = picks.every((p) => p.params?.bps !== undefined)
    ? picks.map((p) => p.params?.bps ?? 0)
    : equalShares(picks.length);
  const cadence =
    input.cadence ?? (picks.some((p) => p.preset.ruleSet.cadence === 'weekly') ? 'weekly' : 'daily');
  const bps = (i: number) => shares[i] as number;

  if (!picks.some((p) => p.preset.source === 'nft')) {
    const branches = picks.map((p, i): Branch => {
      const branch = p.preset.ruleSet.branches[0] as Branch;
      return { ...structuredClone(branch), bps: bps(i) };
    });
    return ruleSetV1Schema.parse({ schema: 1, engine: 1, cadence, branches });
  }

  const branches = picks.map((p, i): unknown => {
    const meta = p.preset;
    if (meta.source === 'token') {
      return { ...structuredClone(meta.ruleSet.branches[0]), bps: bps(i), source: { kind: 'token' } };
    }
    const nft = p.params?.nft;
    if (!nft) throw new Error(`${p.id} needs the NFT collection.`);
    return {
      ...structuredClone(meta.ruleSet.branches[0]),
      bps: bps(i),
      filters: [
        { kind: 'minNftCount', count: nft.minNftCount ?? 1 },
        { kind: 'minHoldHours', hours: nft.minHoldHours ?? MIN_HOLD_HOURS_FLOOR },
      ],
      source: {
        kind: 'nftHolders',
        chain: nft.chain,
        collection: nft.collection,
        startAfterDays: nft.startAfterDays ?? 0,
      },
    };
  });
  return ruleSetV2Schema.parse({ schema: 2, engine: 2, cadence, branches });
}

/**
 * The rule set of a launch whose only program is Yap. Round length, gates and mentions are not in it (they live in the
 * round schedule), so every Yap launch has the same rule set and hash. Throws when Yap is mixed with another program.
 */
export function buildYapRuleSet(input: Pick<ProgramsConfig, 'presets'>): RuleSetV3 {
  if (input.presets.length !== 1 || !input.presets[0] || !isYapPresetId(input.presets[0].id)) {
    throw new Error('Yap cannot be combined with other programs.');
  }
  return ruleSetV3Schema.parse(structuredClone(YAP_RULE_SET));
}

/**
 * Whether a `programs` block needs rule set schema 4: a Security scan, a schedule the creator chose, or Yap next to another
 * program. Anything else is built exactly as before (schemas 1 to 3), so every earlier rule set hash stays the same.
 */
export function needsRuleSetV4(
  input: Pick<ProgramsConfig, 'presets'> & {
    security?: ProgramsConfig['security'];
    snowball?: ProgramsConfig['snowball'];
  },
): boolean {
  return (
    input.security !== undefined ||
    input.snowball !== undefined ||
    input.presets.some((p) => p.params?.everyHours !== undefined) ||
    (input.presets.length > 1 && input.presets.some((p) => isYapPresetId(p.id)))
  );
}

/** The pick of a `programs` block that is Yap, if any. */
export function yapPickOf(
  input: Pick<ProgramsConfig, 'presets'>,
): ProgramsConfig['presets'][number] | undefined {
  return input.presets.find((p) => isYapPresetId(p.id));
}

/** The preset ids of a `programs` block, in branch order (the Security scan, then Snowball, when asked for, are the last branches). */
export function pickedPresetIds(
  input: Pick<ProgramsConfig, 'presets'> & {
    security?: ProgramsConfig['security'];
    snowball?: ProgramsConfig['snowball'];
  },
): KnownPresetId[] {
  return [
    ...input.presets.map((p) => p.id),
    ...(input.security ? SECURITY_PRESET_IDS : []),
    ...(input.snowball ? SNOWBALL_PRESET_IDS : []),
  ];
}
