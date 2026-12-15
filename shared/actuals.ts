// Pure helpers that put plan (familyBudget JSON) next to real transactions.
// Client-safe; tested from server/actuals.test.ts.
import { budgetKeyForPlan } from "./categoryMap";
import type { CategoryMonthTotal } from "./transactions";

/** "YYYY-MM" for a local date. */
export function monthKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** The month before "YYYY-MM". */
export function prevMonthKey(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * Month to show as "this month": today's month when it has data, otherwise
 * the latest month with data (imports can lag; demo data is fixed in time).
 */
export function pickFocusMonth(months: string[], today: string): string {
  if (months.includes(today) || months.length === 0) return today;
  return [...months].sort()[months.length - 1];
}

/** Budget key → spent in that month (positive EUR). */
export function spendByBudgetKey(
  rows: CategoryMonthTotal[],
  month: string
): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of rows) {
    if (r.month !== month) continue;
    map.set(r.budgetKey, round2((map.get(r.budgetKey) ?? 0) + r.expense));
  }
  return map;
}

// ── Installments ────────────────────────────────────────────

type InstallmentLike = {
  startYear: number;
  startMonth: number; // 1-12
  installmentCount: number;
};

/** Installments due so far, counting the current month (0..installmentCount). */
export function installmentPaidCount(i: InstallmentLike, today: Date): number {
  const months =
    (today.getFullYear() - i.startYear) * 12 +
    (today.getMonth() + 1 - i.startMonth);
  return Math.max(0, Math.min(i.installmentCount, months + 1));
}

/** True once the last installment's month is in the past. */
export function isInstallmentFinished(
  i: InstallmentLike,
  today: Date
): boolean {
  const last = i.startYear * 12 + (i.startMonth - 1) + i.installmentCount - 1;
  const now = today.getFullYear() * 12 + today.getMonth();
  return now > last;
}

// ── Plan vs actual ──────────────────────────────────────────

export type ActualStatus = "Odendi" | "Bekliyor" | "Asildi";

export type PlanActual = {
  budgetKey: string;
  /** Real spend in the item's budget key for the month. */
  actual: number;
  /** Sum of plan items sharing the budget key. */
  planTotal: number;
  status: ActualStatus;
};

/**
 * Real spend per budget key is shared out over the plan items of that key in
 * the given order. An item is "Odendi" when the spend covers it, "Asildi" for
 * every item of a key whose spend exceeds the key's plan total, else "Bekliyor".
 */
export function allocatePlanActuals(
  items: { id: string; category: string; amount: number }[],
  actualByKey: Map<string, number>
): Map<string, PlanActual> {
  const planTotals = new Map<string, number>();
  for (const it of items) {
    const k = budgetKeyForPlan(it.category);
    planTotals.set(k, (planTotals.get(k) ?? 0) + it.amount);
  }
  const left = new Map(actualByKey);
  const out = new Map<string, PlanActual>();
  for (const it of items) {
    const k = budgetKeyForPlan(it.category);
    const actual = actualByKey.get(k) ?? 0;
    const planTotal = round2(planTotals.get(k) ?? 0);
    const avail = left.get(k) ?? 0;
    const covered = avail + 0.005 >= it.amount && it.amount > 0;
    left.set(k, Math.max(0, avail - it.amount));
    out.set(it.id, {
      budgetKey: k,
      actual,
      planTotal,
      status:
        actual > planTotal + 0.005 ? "Asildi" : covered ? "Odendi" : "Bekliyor",
    });
  }
  return out;
}

/**
 * 0..1 — how well real spending stayed inside the plan.
 *  - with limits: share of limits not exceeded
 *  - else with planned expenses: planned / actual, capped at 1
 *  - nothing planned or nothing spent: 1 (no evidence of overspending)
 */
export function budgetAdherence(params: {
  limits: { category: string; limit: number }[];
  actualByKey: Map<string, number>;
  planExpenseTotal: number;
  actualExpenseTotal: number;
}): number {
  const { limits, actualByKey, planExpenseTotal, actualExpenseTotal } = params;
  if (limits.length > 0) {
    const kept = limits.filter(
      l => (actualByKey.get(budgetKeyForPlan(l.category)) ?? 0) <= l.limit
    ).length;
    return kept / limits.length;
  }
  if (planExpenseTotal > 0 && actualExpenseTotal > 0)
    return Math.min(1, planExpenseTotal / actualExpenseTotal);
  return 1;
}

// ── Reports ─────────────────────────────────────────────────

export type CategoryChange = {
  budgetKey: string;
  current: number;
  previous: number;
  /** % change vs previous month; null when previous is 0. */
  pct: number | null;
};

/** Per budget key spend in `month` vs `prev`, sorted by current spend desc. */
export function categoryChanges(
  rows: CategoryMonthTotal[],
  month: string,
  prev: string
): CategoryChange[] {
  const cur = spendByBudgetKey(rows, month);
  const old = spendByBudgetKey(rows, prev);
  const keys = new Set(Array.from(cur.keys()).concat(Array.from(old.keys())));
  return Array.from(keys)
    .map(budgetKey => {
      const current = cur.get(budgetKey) ?? 0;
      const previous = old.get(budgetKey) ?? 0;
      return {
        budgetKey,
        current,
        previous,
        pct: pctChange(current, previous),
      };
    })
    .sort((a, b) => b.current - a.current);
}

/** % change between two values; null when the base is 0. */
export function pctChange(current: number, previous: number): number | null {
  return previous > 0 ? ((current - previous) / previous) * 100 : null;
}

// ── Debts ───────────────────────────────────────────────────

/** Ledger category that records payments for a plan debt, by debt name. */
export function debtTransactionCategory(debtName: string): string | null {
  return /erste/i.test(debtName) ? "Kredi taksiti (Erste)" : null;
}

/** Number of payments and total paid for one ledger category, all months. */
export function paidForCategory(
  rows: CategoryMonthTotal[],
  category: string
): { count: number; amount: number } {
  let count = 0;
  let cents = 0;
  for (const r of rows) {
    if (r.category !== category) continue;
    count += r.count;
    cents += Math.round(r.expense * 100);
  }
  return { count, amount: cents / 100 };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
