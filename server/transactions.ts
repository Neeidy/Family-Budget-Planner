import { createHash } from "node:crypto";
import { and, count, desc, eq, gte, like, lt, or, sql } from "drizzle-orm";
import { transactions, type InsertTransaction } from "../drizzle/schema";
import type { TransactionSource } from "../shared/transactions";
import { getDb } from "./db";

// Kept separate from ./db so existing tests that mock "./db" with a fixed
// export list stay untouched.

export type TransactionFilter = {
  month?: string; // YYYY-MM
  source?: TransactionSource;
  search?: string;
};

export type TransactionItem = {
  id: number;
  source: TransactionSource;
  date: string; // YYYY-MM-DD
  amount: number; // EUR, expense negative
  currency: string;
  counterparty: string;
  description: string;
  category: string | null;
};

export type TransactionListResult = {
  month: string | null;
  months: string[];
  items: TransactionItem[];
};

const LIST_LIMIT = 2000;

function nextMonthStart(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12
    ? `${y + 1}-01-01`
    : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

function matchesSearch(it: TransactionItem, q: string): boolean {
  const needle = q.toLocaleLowerCase("tr");
  return (
    it.counterparty.toLocaleLowerCase("tr").includes(needle) ||
    it.description.toLocaleLowerCase("tr").includes(needle)
  );
}

/**
 * In-memory version of the list query. Used for demo data (never touches the
 * DB) and mirrors the SQL path: month falls back to the latest month with data.
 */
export function listFromItems(
  all: readonly TransactionItem[],
  filter: TransactionFilter
): TransactionListResult {
  const months = Array.from(new Set(all.map(it => it.date.slice(0, 7))))
    .sort()
    .reverse();
  const month = filter.month ?? months[0] ?? null;
  const search = filter.search?.trim();
  const items = all
    .filter(it => (month ? it.date.startsWith(month) : true))
    .filter(it => (filter.source ? it.source === filter.source : true))
    .filter(it => (search ? matchesSearch(it, search) : true))
    .sort((a, b) =>
      a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1
    );
  return { month, months, items };
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, ch => `\\${ch}`);
}

export async function listTransactions(
  familyId: string,
  filter: TransactionFilter
): Promise<TransactionListResult> {
  const db = await getDb();
  if (!db) return { month: null, months: [], items: [] };

  const monthRows = await db
    .selectDistinct({
      m: sql<string>`DATE_FORMAT(${transactions.date}, '%Y-%m')`,
    })
    .from(transactions)
    .where(eq(transactions.familyId, familyId));
  const months = monthRows
    .map(r => r.m)
    .sort()
    .reverse();
  const month = filter.month ?? months[0] ?? null;

  const conds = [eq(transactions.familyId, familyId)];
  if (month) {
    conds.push(gte(transactions.date, `${month}-01`));
    conds.push(lt(transactions.date, nextMonthStart(month)));
  }
  if (filter.source) conds.push(eq(transactions.source, filter.source));
  const search = filter.search?.trim();
  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    conds.push(
      or(
        like(transactions.counterparty, pattern),
        like(transactions.description, pattern)
      )!
    );
  }

  const rows = await db
    .select()
    .from(transactions)
    .where(and(...conds))
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(LIST_LIMIT);

  const items: TransactionItem[] = rows.map(r => ({
    id: r.id,
    source: r.source,
    date: r.date,
    amount: Number(r.amount),
    currency: r.currency,
    counterparty: r.counterparty,
    description: r.description,
    category: r.category,
  }));
  return { month, months, items };
}

// ---- Aggregation input (monthly summary / category totals) ----

export type AggregateFilter = {
  source?: TransactionSource;
  from?: string; // YYYY-MM, inclusive
  to?: string; // YYYY-MM, inclusive
};

export type AggregationRow = Pick<
  TransactionItem,
  "date" | "amount" | "category" | "source" | "counterparty" | "description"
>;

/** In-memory filter, mirrors the SQL in listForAggregation (used for demo data). */
export function filterForAggregation<T extends AggregationRow>(
  all: readonly T[],
  filter: AggregateFilter
): T[] {
  return all.filter(
    it =>
      (!filter.source || it.source === filter.source) &&
      (!filter.from || it.date >= `${filter.from}-01`) &&
      (!filter.to || it.date < nextMonthStart(filter.to))
  );
}

/** Every row needed for aggregates (no month default, no list limit). */
export async function listForAggregation(
  familyId: string,
  filter: AggregateFilter
): Promise<AggregationRow[]> {
  const db = await getDb();
  if (!db) return [];
  const conds = [eq(transactions.familyId, familyId)];
  if (filter.source) conds.push(eq(transactions.source, filter.source));
  if (filter.from) conds.push(gte(transactions.date, `${filter.from}-01`));
  if (filter.to) conds.push(lt(transactions.date, nextMonthStart(filter.to)));
  const rows = await db
    .select({
      date: transactions.date,
      amount: transactions.amount,
      category: transactions.category,
      source: transactions.source,
      counterparty: transactions.counterparty,
      description: transactions.description,
    })
    .from(transactions)
    .where(and(...conds));
  return rows.map(r => ({
    date: r.date,
    amount: Number(r.amount),
    category: r.category,
    source: r.source,
    counterparty: r.counterparty,
    description: r.description,
  }));
}

// ---- Import (CLI only, no HTTP entry point) ----

export type ErsteRow = {
  tarih: string;
  tutar: string;
  para_birimi: string;
  karsi_taraf: string | null;
  aciklama: string | null;
  durum: string | null;
  ref: string | null;
  /** Final category from the finance ledger (manual edits included); empty = uncategorized. */
  kategori?: string | null;
};

/** Advanzia card statement row (parsed from the monthly PDF); ref is unique ("ADVZ-…"). */
export type AdvanziaRow = ErsteRow & { ref: string };

/**
 * Deterministic per-row key. Erste refs are NOT unique on their own (one ref
 * can cover several bookings with different amount/description), so the ref is
 * suffixed with a short hash of date|amount|description. Same row in a later
 * export → same key → re-import is a no-op.
 */
export function ersteExternalRef(r: ErsteRow): string {
  const h = createHash("sha256")
    .update([r.tarih, r.tutar, r.aciklama ?? ""].join("|"))
    .digest("hex")
    .slice(0, 12);
  const ref = (r.ref ?? "").trim();
  return ref ? `${ref}:${h}` : `h:${h}`;
}

export function mapErsteRow(familyId: string, r: ErsteRow): InsertTransaction {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.tarih))
    throw new Error(`Geçersiz tarih: ${r.tarih}`);
  if (!/^-?\d+(\.\d{1,2})?$/.test(r.tutar))
    throw new Error(`Geçersiz tutar: ${r.tutar}`);
  if (r.para_birimi !== "EUR")
    throw new Error(`Yalnız EUR destekleniyor: ${r.para_birimi}`);
  return {
    familyId,
    source: "erste",
    externalRef: ersteExternalRef(r),
    date: r.tarih,
    amount: r.tutar,
    currency: "EUR",
    counterparty: (r.karsi_taraf ?? "").slice(0, 255),
    description: r.aciklama ?? "",
    category: (r.kategori ?? "").slice(0, 64) || null,
    paymentStatus: r.durum || null,
  };
}

/** Garanti BBVA card row: TRY statement converted to EUR (ECB rate) on the Mac side; ref "GRT-…". */
export function mapGarantiRow(
  familyId: string,
  r: AdvanziaRow
): InsertTransaction {
  if (!/^GRT-[0-9a-f]{12}$/.test(r.ref ?? ""))
    throw new Error(`Geçersiz Garanti ref: ${r.ref}`);
  return { ...mapErsteRow(familyId, r), source: "garanti", externalRef: r.ref };
}

/** Akbank TRY current account (CSV export), converted to EUR on the Mac side; ref "AKB-…". */
export function mapAkbankRow(
  familyId: string,
  r: AdvanziaRow
): InsertTransaction {
  if (!/^AKB-[0-9a-f]{12}$/.test(r.ref ?? ""))
    throw new Error(`Geçersiz Akbank ref: ${r.ref}`);
  return { ...mapErsteRow(familyId, r), source: "akbank", externalRef: r.ref };
}

export function mapAdvanziaRow(
  familyId: string,
  r: AdvanziaRow
): InsertTransaction {
  if (!/^ADVZ-[0-9a-f]{12}$/.test(r.ref ?? ""))
    throw new Error(`Geçersiz Advanzia ref: ${r.ref}`);
  return {
    ...mapErsteRow(familyId, r),
    source: "advanzia",
    externalRef: r.ref,
  };
}

/**
 * Insert rows; on a duplicate (familyId, source, externalRef) only the
 * ledger-derived text fields (category, counterparty, description) are
 * refreshed, so a re-sync picks up re-categorisations and parser fixes; date and
 * amount never change for an existing key.
 */
export async function insertTransactions(
  rows: InsertTransaction[]
): Promise<void> {
  const db = await getDb();
  if (!db)
    throw new Error("[Database] DATABASE_URL yok, içe aktarma yapılamaz");
  const CHUNK = 200;
  for (let i = 0; i < rows.length; i += CHUNK) {
    await db
      .insert(transactions)
      .values(rows.slice(i, i + CHUNK))
      .onDuplicateKeyUpdate({
        set: {
          category: sql.raw("values(`category`)"),
          counterparty: sql.raw("values(`counterparty`)"),
          description: sql.raw("values(`description`)"),
        },
      });
  }
}

export async function countTransactions(
  familyId: string,
  source: TransactionSource
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("[Database] DATABASE_URL yok");
  const [row] = await db
    .select({ n: count() })
    .from(transactions)
    .where(
      and(eq(transactions.familyId, familyId), eq(transactions.source, source))
    );
  return row?.n ?? 0;
}
