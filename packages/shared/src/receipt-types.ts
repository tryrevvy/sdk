/** Receipt types for `/receipts` filters and rows. */
export const RECEIPT_TYPES = [
  'claim',
  'mind_share',
  /** Any-quote vault: the Mind share's quote swapped to ETH (amountIn in quote, ethOut in ETH). */
  'mind_swap',
  /** Any-quote vault: a Mind share that could not be swapped waits in the vault. */
  'mind_park',
  /** Any-quote vault: parked Mind share released to the fallback. */
  'mind_release',
  'fallback_burn',
  'burn_deferred',
  'fallback_dividends',
  'dividends_deferred',
  'fallback_creator',
  'treasury_pay',
  'creator_pay',
  /** Holders line of a Clanker vault: share set aside, pushed, rerouted after a stop, or flushed to burn. */
  'holders_pay',
  'owed',
  /** Adopt vault: Revvy's fixed share of what the vault received (its own receipt, never a holders line). */
  'revvy_cut',
  'starting_credits',
  'fuel',
  'treasury_withdraw',
  'rotation',
  'admin_withdraw',
  'pause',
  'upgrade',
  'skipped_run',
  /** Quantum vault: a signed spend the WotsVault executed (counterparty = target). */
  'quantum_spend',
  /** Quantum vault: the manager changed (counterparty = the new manager). */
  'quantum_manager',
  /** Quantum vault: the key set was replaced (counterparty = the new key owner). */
  'quantum_root',
] as const;

export type ReceiptType = (typeof RECEIPT_TYPES)[number];
