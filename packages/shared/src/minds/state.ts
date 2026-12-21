/** Mind states in priority order: the first that applies wins. */
export const MIND_STATES = [
  'suspended',
  'paused',
  'unavailable',
  'waking_up',
  'asleep',
  'resting',
  'awake',
] as const;
export type MindState = (typeof MIND_STATES)[number];

export const MIND_FLAGS = [
  'low_fuel',
  'extra_fees_to_fallback',
  'x_not_connected',
  'waiting_for_creator',
  'banned',
] as const;
export type MindFlag = (typeof MIND_FLAGS)[number];

export interface MindStateInput {
  /** moderation suspension */
  suspended: boolean;
  banned: boolean;
  /** the creator paused the mind */
  paused: boolean;
  /** the pinned brain is gone or the provider is out (`minds.unavailable_reason`) */
  unavailable: boolean;
  /** attached, but its first thought has not run yet */
  wakingUp: boolean;
  /** launched but the creator has not finished the mind's setup */
  waitingForCreator: boolean;
  /** balance minus open holds */
  spendableMicro: bigint;
  /** what one full turn needs: below it the mind cannot start a turn, and the turns are admitted by this same bar */
  minThoughtMicro: bigint;
  dayLimitMicro: bigint;
  daySpendMicro: bigint;
  /** whole-balance runway: below one day of the limit raises the Low fuel flag */
  balanceMicro: bigint;
  /** the cap is reached and new fees go to the launch-fixed fallback */
  routingToFallback: boolean;
  xConnected: boolean;
}

export interface DerivedMind {
  state: MindState;
  flags: MindFlag[];
}

/** Pure state derivation; shared by the backend and the frontend badges. Banned minds read as suspended. */
export function deriveMindState(i: MindStateInput): DerivedMind {
  const flags: MindFlag[] = [];
  if (i.banned) flags.push('banned');
  if (i.waitingForCreator) flags.push('waiting_for_creator');
  if (!i.xConnected) flags.push('x_not_connected');
  if (i.balanceMicro < i.dayLimitMicro) flags.push('low_fuel');
  if (i.routingToFallback) flags.push('extra_fees_to_fallback');

  let state: MindState;
  if (i.suspended || i.banned) state = 'suspended';
  else if (i.paused) state = 'paused';
  else if (i.unavailable) state = 'unavailable';
  else if (i.wakingUp) state = 'waking_up';
  else if (i.spendableMicro < i.minThoughtMicro) state = 'asleep';
  else if (i.dayLimitMicro - i.daySpendMicro < i.minThoughtMicro) state = 'resting';
  else state = 'awake';
  return { state, flags };
}
