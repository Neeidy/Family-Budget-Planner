import { useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { monthKeyOf, pickFocusMonth, spendByBudgetKey } from "@shared/actuals";
import type { MonthlySummary } from "@shared/transactions";

/**
 * Real bank/card transaction aggregates (household-wide — transactions carry
 * no owner). `focusMonth` is today's month, or the latest month with data
 * when the import lags (demo data is fixed in time).
 */
export function useActuals() {
  const summaryQ = trpc.transactions.monthlySummary.useQuery(undefined, {
    staleTime: 60_000,
  });
  const categoryQ = trpc.transactions.categoryTotals.useQuery(undefined, {
    staleTime: 60_000,
  });

  return useMemo(() => {
    const months = summaryQ.data ?? [];
    const categories = categoryQ.data ?? [];
    const today = monthKeyOf(new Date());
    const focusMonth = pickFocusMonth(
      months.map(m => m.month),
      today
    );
    const empty: MonthlySummary = {
      month: focusMonth,
      income: 0,
      expense: 0,
      net: 0,
      transfer: 0,
      count: 0,
    };
    return {
      isLoading: summaryQ.isLoading || categoryQ.isLoading,
      months,
      categories,
      focusMonth,
      isCurrentMonth: focusMonth === today,
      focus: months.find(m => m.month === focusMonth) ?? empty,
      /** Budget key → spent in `month` (positive EUR). */
      spendFor: (month: string) => spendByBudgetKey(categories, month),
      /** Category rows of one month. */
      rowsFor: (month: string) => categories.filter(r => r.month === month),
    };
  }, [summaryQ.data, summaryQ.isLoading, categoryQ.data, categoryQ.isLoading]);
}
