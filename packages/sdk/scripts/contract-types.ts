import {
  API_ERROR_CODES,
  cancelLaunchResponseSchema,
  keyLaunchBodySchema,
  keyLaunchResponseSchema,
  launchpadSchema,
  launchStatusResponseSchema,
  launchSubmittedResponseSchema,
  tokenDetailResponseSchema,
  uploadImageResponseSchema,
  v5QuoteSchema,
  v5QuotesQuerySchema,
} from '@revvy/shared';
import { compile, type JSONSchema } from 'json-schema-to-typescript';
import { z } from 'zod';

/**
 * The API shapes the SDK exposes, generated from the shared zod schemas the API validates with. Requests are typed as
 * the API accepts them (`input`: defaults may be left out), responses as it answers them (`output`).
 */
const CONTRACT: ReadonlyArray<readonly [name: string, schema: z.ZodType, io: 'input' | 'output']> = [
  ['LaunchInput', keyLaunchBodySchema, 'input'],
  ['QuotesQuery', v5QuotesQuerySchema, 'input'],
  ['KeyLaunchResponse', keyLaunchResponseSchema, 'output'],
  ['LaunchStatusResponse', launchStatusResponseSchema, 'output'],
  ['LaunchSubmittedResponse', launchSubmittedResponseSchema, 'output'],
  ['CancelLaunchResponse', cancelLaunchResponseSchema, 'output'],
  ['Quote', v5QuoteSchema, 'output'],
  ['Launchpad', launchpadSchema, 'output'],
  ['UploadImageResponse', uploadImageResponseSchema, 'output'],
  ['TokenDetail', tokenDetailResponseSchema, 'output'],
];

const BANNER = `/**
 * Generated from the zod schemas of the Revvy API by scripts/gen-contract-types.ts. Do not edit by hand: run
 * \`pnpm --filter @tryrevvy/sdk gen:types\` after a contract change (a spec fails while this file is stale).
 */`;

type Schema = Record<string, unknown>;

/** Every named definition once: two schemas naming the same definition must agree on it. */
function mergeDefs(into: Record<string, Schema>, defs: Record<string, Schema> | undefined): void {
  for (const [name, def] of Object.entries(defs ?? {})) {
    const known = into[name];
    if (known && JSON.stringify(known) !== JSON.stringify(def)) {
      throw new Error(`The contract defines ${name} twice with different shapes.`);
    }
    into[name] = def;
  }
}

/**
 * Key launches refuse a mind draft (no mind over the API) and the retired standalone prize draw; the API accepts both
 * fields only to say why. The SDK's input type leaves them out so a typed caller cannot send them.
 */
function withoutRetiredFields(name: string, doc: Schema): Schema {
  if (name !== 'LaunchInput') return doc;
  const { mindDraftId: _mind, prize: _prize, ...properties } = doc.properties as Record<string, Schema>;
  return { ...doc, properties };
}

/** The TypeScript source of the SDK's API types (deterministic, so a spec can hold the committed file to it). */
export async function generateContractTypes(): Promise<string> {
  const defs: Record<string, Schema> = {};
  const properties: Record<string, Schema> = {};
  for (const [name, schema, io] of CONTRACT) {
    const {
      $defs,
      $schema: _schema,
      ...doc
    } = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Schema & {
      $defs?: Record<string, Schema>;
    };
    mergeDefs(defs, $defs);
    properties[name] = { ...withoutRetiredFields(name, doc), title: name };
  }
  const root = {
    title: 'RevvyApiContract',
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
    $defs: defs,
  };
  const source = await compile(root as JSONSchema, 'RevvyApiContract', {
    bannerComment: BANNER,
    additionalProperties: false,
    declareExternallyReferenced: true,
    maxItems: -1,
    unreachableDefinitions: false,
    style: { singleQuote: true, printWidth: 110, trailingComma: 'all' },
  });
  const codes = API_ERROR_CODES.map((c) => `'${c}'`).join(' | ');
  return `${source}\n/** Every error code the Revvy API answers with, in \`error.code\` of its error body. */\nexport type ApiErrorCode = ${codes};\n`;
}
