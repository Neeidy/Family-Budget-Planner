// Client-safe transaction helpers (no node / drizzle imports). Lives in
// shared/ so server routers and the client use one definition without pulling
// the schema module.
export const TRANSACTION_SOURCES = [
  "erste",
  "mail",
  "advanzia",
  "garanti",
  "akbank",
] as const;
export type TransactionSource = (typeof TRANSACTION_SOURCES)[number];

export type TransactionTotals = {
  income: number;
  expense: number;
  net: number;
  /** Own-account moves (card bill payments, top-ups, cash deposits): neither income nor expense. */
  transfer: number;
};

/**
 * Categories that move money between the family's own accounts. Mirrors the
 * "Transfer" type in the finance ledger (Kahya Finans Defteri / kategoriler.py);
 * counting them would double-count card spending and inflate income.
 */
export const TRANSFER_CATEGORIES: readonly string[] = [
  "Kendi hesaplar arası",
  "Kendi hesaplar arası (Revolut → TR)",
  "Kredi kartı ödemesi",
  "Nakit yatırma",
  "Arkadaş adına aracılık (Enes)",
];

export function isTransfer(category: string | null | undefined): boolean {
  return !!category && TRANSFER_CATEGORIES.includes(category);
}

/** Sum in integer cents so 0.1 + 0.2 style drift never shows up. */
export function summarize(
  items: { amount: number; category?: string | null }[]
): TransactionTotals {
  let income = 0;
  let expense = 0;
  let transfer = 0;
  for (const it of items) {
    const cents = Math.round(it.amount * 100);
    if (isTransfer(it.category)) transfer += cents;
    else if (cents >= 0) income += cents;
    else expense += cents;
  }
  return {
    income: income / 100,
    expense: expense / 100,
    net: (income + expense) / 100,
    transfer: transfer / 100,
  };
}
