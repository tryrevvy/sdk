import { readFileSync } from 'node:fs';
import type { keyLaunchBodySchema, keyLaunchResponseSchema, launchStatusResponseSchema } from '@revvy/shared';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { generateContractTypes } from '../scripts/contract-types.js';
import type { KeyLaunchResponse, LaunchInput, LaunchStatusResponse } from '../src/generated/contract.js';

describe('the SDK’s API types', () => {
  it('are the ones generated from the current shared schemas (run gen:types after a contract change)', async () => {
    const committed = readFileSync(new URL('../src/generated/contract.ts', import.meta.url), 'utf8');
    expect(committed).toBe(await generateContractTypes());
  }, 30_000);

  it('accept what the API accepts and read what it answers', () => {
    // a typed launch input is a body the API's schema takes
    expectTypeOf<LaunchInput>().toExtend<z.input<typeof keyLaunchBodySchema>>();
    // what the API's schemas produce fits the SDK's response types
    expectTypeOf<z.output<typeof keyLaunchResponseSchema>>().toExtend<KeyLaunchResponse>();
    expectTypeOf<z.output<typeof launchStatusResponseSchema>>().toExtend<LaunchStatusResponse>();
  });
});
