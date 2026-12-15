// Client-safe transaction helpers (no node / drizzle imports). Lives in
// shared/ so server routers and the client use one definition without pulling
// the schema module.
import { budgetKeyForTransaction, merchantOf } from "./categoryMap";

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

export type MonthlySummary = TransactionTotals & {
  month: string; // YYYY-MM
  count: number;
};

export type CategoryMonthTotal = {
  month: string; // YYYY-MM
  category: string | null; // ledger category, null = uncategorized
  budgetKey: string; // shared/categoryMap.ts
  /** Known merchant (categoryMap.KNOWN_MERCHANTS) or null. */
  merchant: string | null;
  /** Positive EUR spent (outgoing, non-transfer rows only). */
  expense: number;
  count: number;
};

type AggregationItem = {
  date: string;
  amount: number;
  category?: string | null;
  counterparty?: string;
  description?: string;
};

/** Month → income / expense / net / transfer, oldest month first. */
export function summarizeByMonth(items: AggregationItem[]): MonthlySummary[] {
  const byMonth = new Map<string, AggregationItem[]>();
  for (const it of items) {
    const m = it.date.slice(0, 7);
    const arr = byMonth.get(m);
    if (arr) arr.push(it);
    else byMonth.set(m, [it]);
  }
  return Array.from(byMonth.keys())
    .sort()
    .map(month => {
      const rows = byMonth.get(month)!;
      return { month, ...summarize(rows), count: rows.length };
    });
}

/**
 * Month × category spending. Same rule as summarize(): transfers are skipped
 * and only outgoing amounts count, so a month's rows add up to -expense.
 */
export function expenseByMonthCategory(
  items: AggregationItem[]
): CategoryMonthTotal[] {
  const acc = new Map<
    string,
    {
      month: string;
      category: string | null;
      budgetKey: string;
      merchant: string | null;
      cents: number;
      count: number;
    }
  >();
  for (const it of items) {
    if (isTransfer(it.category)) continue;
    const cents = Math.round(it.amount * 100);
    if (cents >= 0) continue;
    const month = it.date.slice(0, 7);
    const category = it.category || null;
    const text = `${it.counterparty ?? ""} ${it.description ?? ""}`;
    const budgetKey = budgetKeyForTransaction(category, text);
    const merchant = merchantOf(text);
    const k = `${month}|${category ?? ""}|${budgetKey}|${merchant ?? ""}`;
    const cur = acc.get(k);
    if (cur) {
      cur.cents += -cents;
      cur.count += 1;
    } else
      acc.set(k, {
        month,
        category,
        budgetKey,
        merchant,
        cents: -cents,
        count: 1,
      });
  }
  return Array.from(acc.values())
    .map(r => ({
      month: r.month,
      category: r.category,
      budgetKey: r.budgetKey,
      merchant: r.merchant,
      expense: r.cents / 100,
      count: r.count,
    }))
    .sort((a, b) =>
      a.month === b.month ? b.expense - a.expense : a.month < b.month ? -1 : 1
    );
}
