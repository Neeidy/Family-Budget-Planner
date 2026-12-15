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
  merchantOf,
  planMatcher,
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
      merchant: null,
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

  const monthRow = (
    category: string | null,
    budgetKey: string,
    expense: number,
    merchant: string | null = null
  ) => ({ month: "2026-12", category, budgetKey, merchant, expense, count: 1 });

  it("allocatePlanActuals: paid / pending / exceeded per plan item", () => {
    const rows = [
      monthRow("Market", "Yiyecek", 120),
      monthRow("Kira", "Konut", 900),
    ];
    const r = allocatePlanActuals(
      [
        { id: "a", category: "Yiyecek", amount: 100 },
        { id: "b", category: "Yiyecek", amount: 50 },
        { id: "c", category: "Konut", amount: 800 },
        { id: "d", category: "Ulasim", amount: 40 },
      ],
      rows
    );
    expect(r.get("a")?.status).toBe("Odendi");
    expect(r.get("b")?.status).toBe("Bekliyor");
    expect(r.get("b")?.planTotal).toBe(150);
    expect(r.get("c")?.status).toBe("Asildi");
    expect(r.get("d")).toMatchObject({ status: "Bekliyor", actual: 0 });
  });

  it("plan item 'Araba | Sigorta' compares with Sigorta rows, not fuel", () => {
    const rows = [
      monthRow("Yakıt", "Araba", 120),
      monthRow("Sigorta", "Diger", 67.78), // HDI
      monthRow("Dijital abonelik", "Abonelik", 13.99, "netflix"),
      monthRow("Dijital abonelik", "Abonelik", 9.99),
    ];
    const r = allocatePlanActuals(
      [
        { id: "ins", category: "Araba", subcategory: "Sigorta", amount: 75 },
        { id: "fuel", category: "Araba", subcategory: "Yakit", amount: 150 },
        {
          id: "nf",
          category: "Abonelik",
          subcategory: "Netflix",
          amount: 13.99,
        },
        { id: "abo", category: "Abonelik", subcategory: "Diğer", amount: 10 },
      ],
      rows
    );
    expect(r.get("ins")).toMatchObject({ actual: 67.78, status: "Bekliyor" });
    expect(r.get("ins")?.matcher).toMatchObject({ kind: "ledger" });
    expect(r.get("fuel")).toMatchObject({ actual: 120, status: "Bekliyor" });
    expect(r.get("nf")).toMatchObject({ actual: 13.99, status: "Odendi" });
    // generic Abonelik item does not count the Netflix row again
    expect(r.get("abo")).toMatchObject({ actual: 9.99 });
  });

  it("plan item names match whole words, not substrings", () => {
    expect(
      planMatcher({ category: "Diger", subcategory: "Kredi taksiti" })
    ).toMatchObject({ kind: "key", key: "Diger" });
    expect(
      planMatcher({ category: "Araba", subcategory: "Araç kiralama" })
    ).toMatchObject({ kind: "key", key: "Araba" });
    expect(
      planMatcher({ category: "Araba", subcategory: "Automobil Club" })
    ).toMatchObject({ kind: "key" });
    expect(
      planMatcher({ category: "Ulasim", subcategory: "Taksi" })
    ).toMatchObject({ kind: "ledger", categories: ["Taksi ve Uber"] });
    expect(
      planMatcher({ category: "Saglik", subcategory: "Özel Sağlık Sigortası" })
    ).toMatchObject({ kind: "ledger", categories: ["Sigorta"] });
    expect(
      planMatcher({
        category: "Ulasim",
        subcategory: "Wiener Linien Jahreskarte",
      })
    ).toMatchObject({ kind: "ledger", categories: ["Toplu taşıma"] });
    expect(
      planMatcher({ category: "AI", subcategory: "Claude Pro" })
    ).toMatchObject({ kind: "merchant", merchant: "claude" });
  });

  it("AI services in 'Dijital abonelik' go to the AI budget key", () => {
    const cats = expenseByMonthCategory([
      {
        date: "2026-12-01",
        amount: -21.6,
        category: "Dijital abonelik",
        counterparty: "ANTHROPIC",
        description: "CLAUDE.AI SUBSCRIPTION",
      },
      {
        date: "2026-12-02",
        amount: -20,
        category: "Dijital abonelik",
        counterparty: "OPENAI *CHATGPT SUBSCR",
        description: "",
      },
      {
        date: "2026-12-03",
        amount: -13.99,
        category: "Dijital abonelik",
        counterparty: "NETFLIX.COM",
        description: "",
      },
    ]);
    const byKey = spendByBudgetKey(cats, "2026-12");
    expect(byKey.get("AI")).toBe(41.6);
    expect(byKey.get("Abonelik")).toBe(13.99);
    expect(cats.find(c => c.merchant === "netflix")?.budgetKey).toBe(
      "Abonelik"
    );
    expect(budgetKeyForTransaction("Market", "ANTHROPIC")).toBe("Yiyecek");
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
    expect(paidForCategory(cats, "Kredi taksiti (Erste)")).toEqual({
      count: 2,
      amount: 308.08,
    });
  });

  it("real plan debt named 'Kredi' links to Erste by default (12 × 154,04)", () => {
    const debts = [
      { id: "d1", name: "Kredi" },
      { id: "d2", name: "HSBC Kreditkarte" },
      { id: "d3", name: "Möbelix Möbelkredit" },
    ];
    expect(debtTransactionCategory(debts[0], debts)).toBe(
      "Kredi taksiti (Erste)"
    );
    expect(debtTransactionCategory(debts[1], debts)).toBeNull();
    expect(debtTransactionCategory(debts[2], debts)).toBeNull();

    const erste = expenseByMonthCategory(
      Array.from({ length: 12 }, (_, i) => ({
        date: `2026-${String(i + 1).padStart(2, "0")}-05`,
        amount: -154.04,
        category: "Kredi taksiti (Erste)",
        counterparty: "ERSTE BANK",
      }))
    );
    const paid = paidForCategory(erste, "Kredi taksiti (Erste)");
    expect(paid).toEqual({ count: 12, amount: 1848.48 });
    expect(Math.round((4939.49 - paid.amount) * 100) / 100).toBe(3091.01);
  });

  it("debt link ignores card debts and breaks ties by monthly payment", () => {
    const rows = expenseByMonthCategory(
      [1, 2, 3].map(m => ({
        date: `2026-0${m}-05`,
        amount: -154.04,
        category: "Kredi taksiti (Erste)",
      }))
    );
    const kredi = { id: "k", name: "Kredi", monthlyPayment: 154.04 };
    const card = { id: "c", name: "Garanti kredi kartı", monthlyPayment: 300 };
    expect(debtTransactionCategory(kredi, [kredi, card], rows)).toBe(
      "Kredi taksiti (Erste)"
    );
    expect(debtTransactionCategory(card, [kredi, card], rows)).toBeNull();
    const other = { id: "o", name: "Kredi Bank Austria", monthlyPayment: 99 };
    expect(debtTransactionCategory(kredi, [kredi, other], rows)).toBe(
      "Kredi taksiti (Erste)"
    );
    expect(debtTransactionCategory(other, [kredi, other], rows)).toBeNull();
    const unnamed = { id: "u", name: "Auto", monthlyPayment: 154.04 };
    expect(debtTransactionCategory(unnamed, [unnamed], rows)).toBe(
      "Kredi taksiti (Erste)"
    );
  });

  it("debt link: explicit choice wins, '' = unlinked, ambiguity = none", () => {
    // a lone non-loan debt is not linked by name alone
    const only = { id: "x", name: "Auto" };
    expect(debtTransactionCategory(only, [only])).toBeNull();
    const off = { id: "k", name: "Kredi", transactionCategory: "" };
    expect(debtTransactionCategory(off, [off])).toBeNull();
    const set = {
      id: "b",
      name: "Barclays",
      transactionCategory: "Taksitli alışveriş ödemesi",
    };
    const k = { id: "k", name: "Kredi" };
    expect(debtTransactionCategory(set, [set, k])).toBe(
      "Taksitli alışveriş ödemesi"
    );
    expect(debtTransactionCategory(k, [set, k])).toBe("Kredi taksiti (Erste)");
    const two = [
      { id: "1", name: "Kredi" },
      { id: "2", name: "Erste Darlehen" },
    ];
    expect(debtTransactionCategory(two[0], two)).toBeNull();
    const explicitErste = {
      id: "e",
      name: "Bank",
      transactionCategory: "Kredi taksiti (Erste)",
    };
    expect(debtTransactionCategory(k, [explicitErste, k])).toBeNull();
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

describe("Apple-billed AI and Turkish dotted I", () => {
  it("maps App Store charges to Claude/Grok by their ledger TRY amount", () => {
    const claude = "APPLE.COM/BILL 6.999,99 TL · ECB kuru 53,7039 (2026-07-12)";
    const grok = "APPLE.COM/BILL 1.749,99 TL · ECB kuru 55,9 (2026-11-15)";
    expect(merchantOf(claude)).toBe("claude");
    expect(merchantOf(grok)).toBe("grok");
    expect(budgetKeyForTransaction("Dijital abonelik", claude)).toBe("AI");
    expect(budgetKeyForTransaction("Dijital abonelik", grok)).toBe("AI");
  });
  it("leaves other App Store charges out of AI", () => {
    const icloud = "APPLE.COM/BILL 549,99 TL · ECB kuru 55,1 (2026-10-17)";
    expect(merchantOf(icloud)).toBeNull();
    expect(budgetKeyForTransaction("Dijital abonelik", icloud)).not.toBe("AI");
  });
  it("matches NETFLİX.COM written with Turkish İ", () => {
    expect(merchantOf("NETFLİX.COM 189,99 TL")).toBe("netflix");
  });
});
