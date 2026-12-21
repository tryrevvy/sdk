import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  API_DEV_BUY_SLIPPAGE_BPS,
  DEFAULT_DEV_BUY_PRICE_MOVE_BPS,
  errorAdvice,
  LAUNCH_CONFIRMATION_GRACE_SECONDS,
  MIN_DEV_BUY_PRICE_MOVE_BPS,
} from '../src/index.js';

const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const EXPIRY = `${LAUNCH_CONFIRMATION_GRACE_SECONDS / 60} minutes after its deadline`;

/** Every "N minutes after its deadline" the text states, with its line breaks folded. */
const statedExpiries = (text: string): string[] =>
  [...text.matchAll(/\d+\s+minutes\s+after\s+its\s+deadline/g)].map((m) => m[0].replace(/\s+/g, ' '));

describe('the confirmation grace the SDK states', () => {
  it('is the one the API applies, in the README and in the advice', () => {
    expect(statedExpiries(README).length).toBeGreaterThan(0);
    for (const stated of statedExpiries(README)) expect(stated).toBe(EXPIRY);
    expect(errorAdvice('TX_REVERTED')).toContain(EXPIRY);
    expect(errorAdvice('CREATOR_MISMATCH')).toContain(EXPIRY);
  });
});

describe('the dev buy price move the README states', () => {
  it('is the option the client takes, with its default, range and the API minimum it sits on', () => {
    const text = README.replace(/\s+/g, ' ');
    expect(README).not.toMatch(/devBuySlippageBps/);
    expect(text).toContain('devBuyPriceMoveBps? })');
    expect(text).toContain(`${API_DEV_BUY_SLIPPAGE_BPS / 100}% plus \`devBuyPriceMoveBps\``);
    expect(text).toContain(
      `It is ${DEFAULT_DEV_BUY_PRICE_MOVE_BPS} (${DEFAULT_DEV_BUY_PRICE_MOVE_BPS / 100}%`,
    );
    expect(text).toContain(
      `must be from ${MIN_DEV_BUY_PRICE_MOVE_BPS} to ${10_000 - API_DEV_BUY_SLIPPAGE_BPS}`,
    );
  });
});
