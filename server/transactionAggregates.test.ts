import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({
  getDb: vi.fn(async () => null),
  getFamilyBudget: vi.fn(),
  saveFamilyBudget: vi.fn(),
  listFamilyBudgetHistory: vi.fn(),
  getFamilyBudgetSnapshot: vi.fn(),
}));

vi.mock("./transactions", async importOriginal => {
  const actual = await importOriginal<typeof import("./transactions")>();
  return { ...actual, listForAggregation: vi.fn() };
});

import { appRouter, FAMILY_ID } from "./routers";
import type { TrpcContext } from "./_core/context";
import { listForAggregation, type AggregationRow } from "./transactions";
import { DEMO_TRANSACTIONS } from "./demo/demoTransactions";
import {
  expenseByMonthCategory,
  summarizeByMonth,
} from "../shared/transactions";
import {
  FALLBACK_BUDGET_KEY,
  TRANSACTION_CATEGORY_TO_BUDGET_KEY,
  budgetKeyForPlan,
  budgetKeyForTransaction,
} from "../shared/categoryMap";
import { CATEGORIES } from "../shared/categories";
import {
  allocatePlanActuals,
  budgetAdherence,
  categoryChanges,
  debtTransactionCategory,
  installmentPaidCount,
  isInstallmentFinished,
  paidForCategory,
  pickFocusMonth,
  spendByBudgetKey,
} from "../shared/actuals";

function makeCtx(opts: {
  isGuest: boolean;
  family: TrpcContext["family"];
}): TrpcContext {
  return {
    family: opts.family,
    isGuest: opts.isGuest,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}
const family = { person: "Benim" } as unknown as TrpcContext["family"];

const row = (
  date: string,
  amount: number,
  category: string | null,
  source: AggregationRow["source"] = "erste"
): AggregationRow => ({ date, amount, category, source });

const ROWS: AggregationRow[] = [
  row("2026-11-01", 2400, "Maaş"),
  row("2026-11-02", -60.1, "Market"),
  row("2026-11-03", -0.2, "Market", "advanzia"),
  row("2026-11-05", -154.04, "Kredi taksiti (Erste)"),
  row("2026-11-10", -500, "Kredi kartı ödemesi"), // transfer
  row("2026-11-11", 500, "Kendi hesaplar arası"), // transfer
  row("2026-11-12", -9.99, null),
  row("2026-10-05", -154.04, "Kredi taksiti (Erste)"),
  row("2026-10-07", -45, "Restoran ve fast food"),
  row("2026-10-08", 5, "Market"), // refund → income, not negative spend
];

describe("category map (transaction → budget key)", () => {
  const budgetKeys = new Set(CATEGORIES.map(c => c.key));

  it("every mapped value is a real budget key", () => {
    for (const v of Object.values(TRANSACTION_CATEGORY_TO_BUDGET_KEY))
      expect(budgetKeys.has(v)).toBe(true);
  });

  it("maps ledger categories to budget keys", () => {
    expect(budgetKeyForTransaction("Market")).toBe("Yiyecek");
    expect(budgetKeyForTransaction("Restoran ve fast food")).toBe("Yiyecek");
    expect(budgetKeyForTransaction("Kira")).toBe("Konut");
    expect(budgetKeyForTransaction("Yakıt")).toBe("Araba");
    expect(budgetKeyForTransaction("Toplu taşıma")).toBe("Ulasim");
    expect(budgetKeyForTransaction("Dijital abonelik")).toBe("Abonelik");
    expect(budgetKeyForTransaction("Şans oyunları")).toBe("Loto");
  });

  it("ambiguous, unknown and empty categories fall back to Diger", () => {
    for (const c of [
      "Sigorta",
      "Mağaza alışverişi",
      "Kredi taksiti (Erste)",
      "Tamamen yeni kategori",
      null,
      "",
    ])
      expect(budgetKeyForTransaction(c)).toBe(FALLBACK_BUDGET_KEY);
  });

  it("covers demo categories so the demo does not collapse into Diger", () => {
    expect(budgetKeyForTransaction("Ulaşım")).toBe("Ulasim");
    expect(budgetKeyForTransaction("Faturalar")).toBe("Konut");
    expect(budgetKeyForTransaction("Evcil Hayvan")).toBe("Porsuk");
    expect(budgetKeyForTransaction("Eğlence")).toBe("Eglence");
  });

  it("normalises plan categories incl. labels and legacy names", () => {
    expect(budgetKeyForPlan("Yiyecek")).toBe("Yiyecek");
    expect(budgetKeyForPlan("Kişisel Bakım")).toBe("KisiselBakim");
    expect(budgetKeyForPlan("Market ve Yaşam")).toBe("Yiyecek");
    expect(budgetKeyForPlan("Konut ve Ev")).toBe("Konut");
    expect(budgetKeyForPlan("Bilinmeyen")).toBe("Diger");
  });
});

describe("summarizeByMonth / expenseByMonthCategory (pure)", () => {
  it("monthly summary keeps transfers out of income/expense", () => {
    const s = summarizeByMonth(ROWS);
    expect(s.map(m => m.month)).toEqual(["2026-10", "2026-11"]);
    expect(s[1]).toEqual({
      month: "2026-11",
      income: 2400,
      expense: -224.33,
      net: 2175.67,
      transfer: 0,
      count: 7,
    });
    expect(s[0]).toMatchObject({ income: 5, expense: -199.04 });
  });

  it("category totals per month add up to that month's expense", () => {
    const cats = expenseByMonthCategory(ROWS);
    for (const m of summarizeByMonth(ROWS)) {
      const sum = cats
        .filter(c => c.month === m.month)
        .reduce((a, c) => a + Math.round(c.expense * 100), 0);
      expect(sum / 100).toBe(-m.expense);
    }
  });

  it("category totals: cent-exact, counts, budget key, no transfers", () => {
    const cats = expenseByMonthCategory(ROWS);
    const nov = cats.filter(c => c.month === "2026-11");
    expect(nov.find(c => c.category === "Market")).toEqual({
      month: "2026-11",
      category: "Market",
      budgetKey: "Yiyecek",
      expense: 60.3,
      count: 2,
    });
    expect(nov.find(c => c.category === null)?.budgetKey).toBe("Diger");
    expect(cats.some(c => c.category === "Kredi kartı ödemesi")).toBe(false);
    expect(nov[0].expense).toBeGreaterThanOrEqual(nov[nov.length - 1].expense);
  });
});

describe("transactions.monthlySummary / categoryTotals — router", () => {
  beforeEach(() => {
    vi.mocked(listForAggregation).mockReset();
    vi.mocked(listForAggregation).mockResolvedValue(ROWS);
  });

  it("family session: aggregates DB rows, transfers excluded", async () => {
    const caller = appRouter.createCaller(makeCtx({ isGuest: false, family }));
    const s = await caller.transactions.monthlySummary();
    expect(listForAggregation).toHaveBeenCalledWith(FAMILY_ID, {});
    expect(s.find(m => m.month === "2026-11")).toMatchObject({
      income: 2400,
      expense: -224.33,
      transfer: 0,
    });
  });

  it("passes source and month range to the DB layer", async () => {
    const caller = appRouter.createCaller(makeCtx({ isGuest: false, family }));
    await caller.transactions.categoryTotals({
      source: "erste",
      from: "2026-10",
      to: "2026-11",
    });
    expect(listForAggregation).toHaveBeenCalledWith(FAMILY_ID, {
      source: "erste",
      from: "2026-10",
      to: "2026-11",
    });
  });

  it("categoryTotals returns budget-keyed rows", async () => {
    const caller = appRouter.createCaller(makeCtx({ isGuest: false, family }));
    const c = await caller.transactions.categoryTotals();
    expect(
      c.find(
        r => r.month === "2026-10" && r.category === "Restoran ve fast food"
      )
    ).toMatchObject({ budgetKey: "Yiyecek", expense: 45, count: 1 });
  });

  it("rejects invalid month / unknown source", async () => {
    const caller = appRouter.createCaller(makeCtx({ isGuest: false, family }));
    await expect(
      caller.transactions.monthlySummary({ from: "2026-13" })
    ).rejects.toThrow();
    await expect(
      caller.transactions.categoryTotals({ source: "x" as never })
    ).rejects.toThrow();
    expect(listForAggregation).not.toHaveBeenCalled();
  });

  it("no session and not demo → UNAUTHORIZED", async () => {
    const caller = appRouter.createCaller(
      makeCtx({ isGuest: false, family: null })
    );
    await expect(caller.transactions.monthlySummary()).rejects.toThrow(
      /Aile oturumu/
    );
    await expect(caller.transactions.categoryTotals()).rejects.toThrow(
      /Aile oturumu/
    );
  });
});

describe("aggregates — demo mode never returns real data", () => {
  const REAL_MARKER = "REAL-FAMILY-CATEGORY";
  beforeEach(() => {
    vi.mocked(listForAggregation).mockReset();
    vi.mocked(listForAggregation).mockResolvedValue([
      row("2026-05-02", -99999.99, REAL_MARKER),
    ]);
  });

  it("guest monthlySummary = DEMO_TRANSACTIONS only, DB never called", async () => {
    const caller = appRouter.createCaller(
      makeCtx({ isGuest: true, family: family })
    );
    const s = await caller.transactions.monthlySummary();
    expect(listForAggregation).not.toHaveBeenCalled();
    expect(s).toEqual(summarizeByMonth([...DEMO_TRANSACTIONS]));
    expect(s.length).toBeGreaterThan(0);
    expect(JSON.stringify(s)).not.toContain("99999");
  });

  it("guest categoryTotals = DEMO_TRANSACTIONS only, DB never called", async () => {
    const caller = appRouter.createCaller(
      makeCtx({ isGuest: true, family: null })
    );
    const c = await caller.transactions.categoryTotals({ from: "2026-05" });
    expect(listForAggregation).not.toHaveBeenCalled();
    expect(JSON.stringify(c)).not.toContain(REAL_MARKER);
    expect(c.every(r => r.month === "2026-05")).toBe(true);
    expect(c.find(r => r.category === "Market")?.budgetKey).toBe("Yiyecek");
  });
});

describe("plan vs actual helpers", () => {
  const cats = expenseByMonthCategory(ROWS);

  it("pickFocusMonth: today if present, else latest month with data", () => {
    expect(pickFocusMonth(["2026-10", "2026-11"], "2026-11")).toBe("2026-11");
    expect(pickFocusMonth(["2026-04", "2026-05"], "2026-12")).toBe("2026-05");
    expect(pickFocusMonth([], "2026-12")).toBe("2026-12");
  });

  it("spendByBudgetKey sums mapped categories for one month", () => {
    const m = spendByBudgetKey(cats, "2026-11");
    expect(m.get("Yiyecek")).toBe(60.3);
    expect(m.get("Diger")).toBe(164.03);
  });

  it("allocatePlanActuals: paid / pending / exceeded per plan item", () => {
    const actual = new Map([
      ["Yiyecek", 120],
      ["Konut", 900],
    ]);
    const r = allocatePlanActuals(
      [
        { id: "a", category: "Yiyecek", amount: 100 },
        { id: "b", category: "Yiyecek", amount: 50 },
        { id: "c", category: "Konut", amount: 800 },
        { id: "d", category: "Ulasim", amount: 40 },
      ],
      actual
    );
    expect(r.get("a")?.status).toBe("Odendi");
    expect(r.get("b")?.status).toBe("Bekliyor");
    expect(r.get("b")?.planTotal).toBe(150);
    expect(r.get("c")?.status).toBe("Asildi");
    expect(r.get("d")).toMatchObject({ status: "Bekliyor", actual: 0 });
  });

  it("budgetAdherence is computed from real spend, not a constant", () => {
    const actualByKey = new Map([
      ["Yiyecek", 300],
      ["Konut", 100],
    ]);
    const limits = [
      { category: "Yiyecek", limit: 250 },
      { category: "Konut", limit: 200 },
    ];
    expect(
      budgetAdherence({
        limits,
        actualByKey,
        planExpenseTotal: 0,
        actualExpenseTotal: 400,
      })
    ).toBe(0.5);
    expect(
      budgetAdherence({
        limits: [],
        actualByKey,
        planExpenseTotal: 300,
        actualExpenseTotal: 400,
      })
    ).toBe(0.75);
  });

  it("installments: finished ones are detected, paid count is capped", () => {
    const inst = { startYear: 2026, startMonth: 1, installmentCount: 6 };
    expect(isInstallmentFinished(inst, new Date(2026, 5, 30))).toBe(false); // June = last
    expect(isInstallmentFinished(inst, new Date(2026, 6, 1))).toBe(true);
    expect(installmentPaidCount(inst, new Date(2026, 11, 15))).toBe(6);
    expect(installmentPaidCount(inst, new Date(2026, 2, 1))).toBe(3);
  });

  it("Erste debt reads paid count/amount from 'Kredi taksiti (Erste)'", () => {
    expect(debtTransactionCategory("Erste Kredi")).toBe(
      "Kredi taksiti (Erste)"
    );
    expect(debtTransactionCategory("Barclays")).toBeNull();
    expect(paidForCategory(cats, "Kredi taksiti (Erste)")).toEqual({
      count: 2,
      amount: 308.08,
    });
  });

  it("categoryChanges: real % change, null when no previous month", () => {
    const ch = categoryChanges(cats, "2026-11", "2026-10");
    const yiyecek = ch.find(c => c.budgetKey === "Yiyecek")!;
    expect(yiyecek.previous).toBe(45);
    expect(yiyecek.pct).toBeCloseTo(((60.3 - 45) / 45) * 100, 5);
    expect(
      categoryChanges(cats, "2026-10", "2026-09").every(c => c.pct === null)
    ).toBe(true);
  });
});
