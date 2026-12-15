// Pure helpers that put plan (familyBudget JSON) next to real transactions.
// Client-safe; tested from server/actuals.test.ts.
import { budgetKeyForPlan, planMatcher, type PlanMatcher } from "./categoryMap";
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
  matcher: PlanMatcher;
  /** Real spend matched to the item (shared by items with the same matcher). */
  actual: number;
  /** Sum of plan items sharing the matcher. */
  planTotal: number;
  status: ActualStatus;
};

/**
 * Each plan item finds its real spend via planMatcher (merchant → ledger
 * category → budget key). Rows taken by a merchant / ledger matcher of some
 * item are not counted again for that budget key's generic items. Spend is
 * shared out over items with the same matcher in the given order: an item is
 * "Odendi" when covered, "Asildi" (all items of the matcher) when spend
 * exceeds their plan total, else "Bekliyor". `rows` = one month.
 */
export function allocatePlanActuals(
  items: {
    id: string;
    category: string;
    subcategory?: string | null;
    amount: number;
  }[],
  rows: CategoryMonthTotal[]
): Map<string, PlanActual> {
  const matchers = items.map(it => planMatcher(it));
  const specific = matchers.filter(m => m.kind !== "key");
  const takenBySpecific = (r: CategoryMonthTotal) =>
    specific.some(m => rowMatches(m, r));
  const actualFor = (m: PlanMatcher) => {
    let cents = 0;
    for (const r of rows) {
      if (!rowMatches(m, r)) continue;
      if (m.kind === "key" && takenBySpecific(r)) continue;
      cents += Math.round(r.expense * 100);
    }
    return cents / 100;
  };

  const planTotals = new Map<string, number>();
  const actuals = new Map<string, number>();
  items.forEach((it, i) => {
    const m = matchers[i];
    planTotals.set(m.id, (planTotals.get(m.id) ?? 0) + it.amount);
    if (!actuals.has(m.id)) actuals.set(m.id, actualFor(m));
  });

  const left = new Map(actuals);
  const out = new Map<string, PlanActual>();
  items.forEach((it, i) => {
    const m = matchers[i];
    const actual = actuals.get(m.id) ?? 0;
    const planTotal = round2(planTotals.get(m.id) ?? 0);
    const avail = left.get(m.id) ?? 0;
    const covered = avail + 0.005 >= it.amount && it.amount > 0;
    left.set(m.id, Math.max(0, avail - it.amount));
    out.set(it.id, {
      matcher: m,
      actual,
      planTotal,
      status:
        actual > planTotal + 0.005 ? "Asildi" : covered ? "Odendi" : "Bekliyor",
    });
  });
  return out;
}

function rowMatches(m: PlanMatcher, r: CategoryMonthTotal): boolean {
  if (m.kind === "merchant") return r.merchant === m.merchant;
  if (m.kind === "ledger")
    return !!r.category && m.categories.includes(r.category);
  return r.budgetKey === m.key;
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

/** Ledger categories a plan debt can be linked to (debt dialog choices). */
export const DEBT_LEDGER_CATEGORIES = [
  "Kredi taksiti (Erste)",
  "Kredi / borç ödemesi",
  "Taksitli alışveriş ödemesi",
] as const;

type DebtLike = {
  id: string;
  name: string;
  monthlyPayment?: number;
  transactionCategory?: string;
};

const LOAN_NAME = /\b(kredi|kredit|darlehen|loan)\b|erste/i;
const CARD_NAME = /kart|card|karte/i;

/**
 * Ledger category whose transactions are this debt's payments.
 *  - explicit `transactionCategory` wins ("" = explicitly not linked)
 *  - otherwise the default link to "Kredi taksiti (Erste)" goes to exactly
 *    one unlinked, non-card debt: the single loan-named one ("Kredi",
 *    "Erste…", "Darlehen"), with ties — or no loan name at all — broken by
 *    monthlyPayment equal to the ledger's per-payment amount. Ambiguous → none.
 *    Nothing is linked by default if another debt is linked to it explicitly.
 */
export function debtTransactionCategory(
  debt: DebtLike,
  all: DebtLike[],
  rows: CategoryMonthTotal[] = []
): string | null {
  if (debt.transactionCategory !== undefined)
    return debt.transactionCategory || null;
  const ERSTE = DEBT_LEDGER_CATEGORIES[0];
  if (all.some(d => d.transactionCategory === ERSTE)) return null;
  const auto = all.filter(
    d => d.transactionCategory === undefined && !CARD_NAME.test(d.name)
  );
  const paid = paidForCategory(rows, ERSTE);
  const perPayment = paid.count > 0 ? paid.amount / paid.count : null;
  const paysErste = (d: DebtLike) =>
    perPayment !== null &&
    !!d.monthlyPayment &&
    Math.abs(d.monthlyPayment - perPayment) < 0.01;
  const loans = auto.filter(d => LOAN_NAME.test(d.name));
  const pool = loans.length > 0 ? loans : auto;
  const pick =
    loans.length === 1
      ? loans[0]
      : pool.filter(paysErste).length === 1
        ? pool.filter(paysErste)[0]
        : null;
  return pick?.id === debt.id ? ERSTE : null;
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
