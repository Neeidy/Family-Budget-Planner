import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InsertTransaction } from "../drizzle/schema";

// In-memory stand-in for MySQL that enforces the same
// (familyId, source, externalRef) unique key as the real table.
const store = new Map<string, InsertTransaction>();
const fakeDb = {
  insert: () => ({
    values: (rows: InsertTransaction[]) => ({
      onDuplicateKeyUpdate: async () => {
        for (const r of rows) {
          const key = `${r.familyId}|${r.source}|${r.externalRef}`;
          if (!store.has(key)) store.set(key, r);
        }
      },
    }),
  }),
};

vi.mock("./db", () => ({
  getDb: vi.fn(async () => fakeDb),
  getFamilyBudget: vi.fn(),
  saveFamilyBudget: vi.fn(),
  listFamilyBudgetHistory: vi.fn(),
  getFamilyBudgetSnapshot: vi.fn(),
}));

vi.mock("./transactions", async importOriginal => {
  const actual = await importOriginal<typeof import("./transactions")>();
  return { ...actual, listTransactions: vi.fn() };
});

import { appRouter, FAMILY_ID } from "./routers";
import type { TrpcContext } from "./_core/context";
import {
  ersteExternalRef,
  insertTransactions,
  listFromItems,
  listTransactions,
  mapAdvanziaRow,
  mapAkbankRow,
  mapErsteRow,
  mapGarantiRow,
  type ErsteRow,
  type TransactionItem,
} from "./transactions";
import { DEMO_TRANSACTIONS } from "./demo/demoTransactions";
import { summarize } from "../shared/transactions";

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

const erste = (over: Partial<ErsteRow>): ErsteRow => ({
  tarih: "2026-11-03",
  tutar: "-12.50",
  para_birimi: "EUR",
  karsi_taraf: "TEST SHOP",
  aciklama: "Kartenzahlung",
  durum: "BOOK",
  ref: "100000000001",
  ...over,
});

// Synthetic fixture — includes one ref shared by two different bookings,
// as seen in real Erste exports.
const FIXTURE: ErsteRow[] = [
  erste({}),
  erste({ tutar: "-3.20", aciklama: "Kartenzahlung 2" }),
  erste({ ref: "100000000002", tarih: "2026-11-05", tutar: "1500.00" }),
  erste({ ref: "", tarih: "2026-10-30", tutar: "-40.00" }),
  erste({ ref: "100000000003", tarih: "2026-10-01", tutar: "-700.00" }),
];

describe("transactions import — Erste mapping", () => {
  it("externalRef is deterministic for the same row", () => {
    expect(ersteExternalRef(erste({}))).toBe(ersteExternalRef(erste({})));
  });

  it("same bank ref with different amount/description gets distinct keys", () => {
    const keys = FIXTURE.map(ersteExternalRef);
    expect(new Set(keys).size).toBe(FIXTURE.length);
    expect(keys[0].startsWith("100000000001:")).toBe(true);
  });

  it("empty ref falls back to a stable hash key", () => {
    const k = ersteExternalRef(erste({ ref: "" }));
    expect(k).toMatch(/^h:[0-9a-f]{12}$/);
    expect(ersteExternalRef(erste({ ref: "" }))).toBe(k);
  });

  it("maps fields and rejects non-EUR / malformed rows", () => {
    const m = mapErsteRow(FAMILY_ID, erste({}));
    expect(m).toMatchObject({
      familyId: FAMILY_ID,
      source: "erste",
      date: "2026-11-03",
      amount: "-12.50",
      currency: "EUR",
      counterparty: "TEST SHOP",
      description: "Kartenzahlung",
      paymentStatus: "BOOK",
    });
    expect(() => mapErsteRow(FAMILY_ID, erste({ para_birimi: "USD" }))).toThrow(
      /EUR/
    );
    expect(() => mapErsteRow(FAMILY_ID, erste({ tutar: "12,50" }))).toThrow();
    expect(() =>
      mapErsteRow(FAMILY_ID, erste({ tarih: "03.11.2026" }))
    ).toThrow();
  });

  it("carries the ledger category; empty means uncategorized", () => {
    expect(mapErsteRow(FAMILY_ID, erste({ kategori: "Market" })).category).toBe(
      "Market"
    );
    expect(mapErsteRow(FAMILY_ID, erste({ kategori: "" })).category).toBeNull();
  });

  it("maps Advanzia rows by their unique ref", () => {
    const m = mapAdvanziaRow(FAMILY_ID, {
      ...erste({}),
      ref: "ADVZ-0123456789ab",
    });
    expect(m).toMatchObject({
      source: "advanzia",
      externalRef: "ADVZ-0123456789ab",
    });
    expect(
      mapAkbankRow(FAMILY_ID, { ...erste({}), ref: "AKB-0123456789ab" })
    ).toMatchObject({ source: "akbank", externalRef: "AKB-0123456789ab" });
    expect(
      mapGarantiRow(FAMILY_ID, { ...erste({}), ref: "GRT-0123456789ab" })
    ).toMatchObject({ source: "garanti", externalRef: "GRT-0123456789ab" });
    expect(() => mapAdvanziaRow(FAMILY_ID, { ...erste({}), ref: "x" })).toThrow(
      /ref/
    );
  });
});

describe("transactions import — idempotent re-import", () => {
  beforeEach(() => store.clear());

  it("second import of the same file does not change row count", async () => {
    const rows = FIXTURE.map(r => mapErsteRow(FAMILY_ID, r));
    await insertTransactions(rows);
    expect(store.size).toBe(FIXTURE.length);
    await insertTransactions(FIXTURE.map(r => mapErsteRow(FAMILY_ID, r)));
    expect(store.size).toBe(FIXTURE.length);
  });

  it("a later export overlapping the first only adds the new rows", async () => {
    await insertTransactions(
      FIXTURE.slice(0, 3).map(r => mapErsteRow(FAMILY_ID, r))
    );
    await insertTransactions(FIXTURE.map(r => mapErsteRow(FAMILY_ID, r)));
    expect(store.size).toBe(FIXTURE.length);
  });
});

const ITEMS: TransactionItem[] = [
  {
    id: 1,
    source: "erste",
    date: "2026-11-03",
    amount: -12.5,
    currency: "EUR",
    counterparty: "TEST SHOP",
    description: "Kartenzahlung",
    category: null,
  },
  {
    id: 2,
    source: "erste",
    date: "2026-11-05",
    amount: 1500,
    currency: "EUR",
    counterparty: "Arbeitgeber",
    description: "Gehalt",
    category: "Gelir",
  },
  {
    id: 3,
    source: "mail",
    date: "2026-11-20",
    amount: -0.1,
    currency: "EUR",
    counterparty: "Online Shop",
    description: "Bestellung",
    category: null,
  },
  {
    id: 4,
    source: "erste",
    date: "2026-10-30",
    amount: -0.2,
    currency: "EUR",
    counterparty: "Bäckerei",
    description: "Semmel",
    category: null,
  },
];

describe("transactions.list — filters (in-memory path)", () => {
  it("month filter returns only that month, newest first", () => {
    const r = listFromItems(ITEMS, { month: "2026-11" });
    expect(r.items.map(i => i.id)).toEqual([3, 2, 1]);
    expect(r.months).toEqual(["2026-11", "2026-10"]);
  });

  it("defaults to the latest month with data", () => {
    expect(listFromItems(ITEMS, {}).month).toBe("2026-11");
  });

  it("source filter", () => {
    const r = listFromItems(ITEMS, { month: "2026-11", source: "mail" });
    expect(r.items.map(i => i.id)).toEqual([3]);
  });

  it("search matches counterparty or description, case-insensitive", () => {
    expect(
      listFromItems(ITEMS, { month: "2026-11", search: "gehalt" }).items.map(
        i => i.id
      )
    ).toEqual([2]);
    expect(
      listFromItems(ITEMS, { month: "2026-10", search: "BÄCK" }).items.map(
        i => i.id
      )
    ).toEqual([4]);
  });

  it("totals are cent-exact", () => {
    expect(
      summarize([{ amount: -0.1 }, { amount: -0.2 }, { amount: 0.3 }])
    ).toEqual({
      income: 0.3,
      expense: -0.3,
      net: 0,
      transfer: 0,
    });
  });

  it("transfers are kept out of income/expense", () => {
    expect(
      summarize([
        { amount: -100, category: "Kredi kartı ödemesi" },
        { amount: 100, category: "Kredi kartı ödemesi" },
        { amount: -40, category: "Market" },
        { amount: 500, category: null },
      ])
    ).toEqual({ income: 500, expense: -40, net: 460, transfer: 0 });
  });
});

describe("transactions.list — router", () => {
  const family = { person: "Benim" } as unknown as TrpcContext["family"];

  beforeEach(() => vi.mocked(listTransactions).mockReset());

  it("family session: passes month/source/search filter to the DB layer", async () => {
    vi.mocked(listTransactions).mockResolvedValue({
      month: "2026-11",
      months: ["2026-11"],
      items: [],
    });
    const caller = appRouter.createCaller(makeCtx({ isGuest: false, family }));
    await caller.transactions.list({
      month: "2026-11",
      source: "erste",
      search: "x",
    });
    expect(listTransactions).toHaveBeenCalledWith(FAMILY_ID, {
      month: "2026-11",
      source: "erste",
      search: "x",
    });
  });

  it("rejects an invalid month", async () => {
    const caller = appRouter.createCaller(makeCtx({ isGuest: false, family }));
    await expect(
      caller.transactions.list({ month: "2026-13" })
    ).rejects.toThrow();
    expect(listTransactions).not.toHaveBeenCalled();
  });

  it("no session and not demo → UNAUTHORIZED", async () => {
    const caller = appRouter.createCaller(
      makeCtx({ isGuest: false, family: null })
    );
    await expect(caller.transactions.list()).rejects.toThrow(/Aile oturumu/);
  });

  it("exposes no mutation (read-only, no HTTP import)", () => {
    const procs = appRouter._def.procedures as Record<
      string,
      { _def: { type: string } }
    >;
    const txProcs = Object.entries(procs).filter(([k]) =>
      k.startsWith("transactions.")
    );
    expect(txProcs.map(([k]) => k).sort()).toEqual([
      "transactions.categoryTotals",
      "transactions.list",
      "transactions.monthlySummary",
    ]);
    expect(txProcs.every(([, p]) => p._def.type === "query")).toBe(true);
  });
});

describe("transactions.list — demo mode", () => {
  beforeEach(() => vi.mocked(listTransactions).mockReset());

  it("guest gets hardcoded sample data and the DB layer is never called", async () => {
    const REAL_MARKER = "REAL-FAMILY-ROW";
    vi.mocked(listTransactions).mockResolvedValue({
      month: "2026-05",
      months: ["2026-05"],
      items: [{ ...ITEMS[0], counterparty: REAL_MARKER, date: "2026-05-02" }],
    });
    const caller = appRouter.createCaller(
      makeCtx({ isGuest: true, family: null })
    );
    const r = await caller.transactions.list({ month: "2026-05" });
    expect(listTransactions).not.toHaveBeenCalled();
    expect(r.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(r)).not.toContain(REAL_MARKER);
    const demoIds = new Set(DEMO_TRANSACTIONS.map(t => t.id));
    expect(r.items.every(i => demoIds.has(i.id))).toBe(true);
  });

  it("guest filters still apply to the sample data", async () => {
    const caller = appRouter.createCaller(
      makeCtx({ isGuest: true, family: null })
    );
    const r = await caller.transactions.list({
      month: "2026-04",
      search: "miete",
    });
    expect(r.items.length).toBe(1);
    expect(r.items[0].date.startsWith("2026-04")).toBe(true);
  });

  it("guest also gets sample data even with a family cookie present", async () => {
    const caller = appRouter.createCaller(
      makeCtx({
        isGuest: true,
        family: { person: "Benim" } as unknown as TrpcContext["family"],
      })
    );
    await caller.transactions.list();
    expect(listTransactions).not.toHaveBeenCalled();
  });
});
