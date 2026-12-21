/** Canonical run skip reasons (same values in `app.runs.skip_reason`). `recipient_blocked`: a payout recipient failed screening. */
export const SKIP_REASONS = [
  'below_claim_threshold',
  'below_action_threshold',
  'gas_too_high',
  'price_check_failed',
  'paused',
  'indexer_lagging',
  'asset_paused',
  'price_stale',
  'recipient_blocked',
] as const;

export type SkipReason = (typeof SKIP_REASONS)[number];
