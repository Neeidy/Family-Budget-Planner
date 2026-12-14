// Client-safe transaction helpers (no node / drizzle imports). Lives in
// shared/ so server routers and the client use one definition without pulling
// the schema module.
export const TRANSACTION_SOURCES = ["erste", "mail", "advanzia"] as const;
export type TransactionSource = (typeof TRANSACTION_SOURCES)[number];

export type TransactionTotals = {
  income: number;
  expense: number;
  net: number;
};

/** Sum in integer cents so 0.1 + 0.2 style drift never shows up. */
export function summarize(items: { amount: number }[]): TransactionTotals {
  let income = 0;
  let expense = 0;
  for (const it of items) {
    const cents = Math.round(it.amount * 100);
    if (cents >= 0) income += cents;
    else expense += cents;
  }
  return {
    income: income / 100,
    expense: expense / 100,
    net: (income + expense) / 100,
  };
}
