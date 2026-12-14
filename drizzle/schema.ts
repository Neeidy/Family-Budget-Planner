import {
  date,
  decimal,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { TRANSACTION_SOURCES } from "../shared/transactions";

// Family shared budget table - no auth required, accessed by familyId
export const familyBudget = mysqlTable("familyBudget", {
  id: int("id").autoincrement().primaryKey(),
  familyId: varchar("familyId", { length: 64 }).notNull().unique(),
  incomes: text("incomes").notNull(),
  expenses: text("expenses").notNull(),
  debts: text("debts").notNull(),
  annualPayments: text("annualPayments").notNull(),
  budgetLimits: text("budgetLimits").notNull(),
  savingsGoals: text("savingsGoals").notNull(),
  installments: text("installments").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type FamilyBudget = typeof familyBudget.$inferSelect;
export type InsertFamilyBudget = typeof familyBudget.$inferInsert;

// Family budget history snapshots — max 30 per family, oldest auto-deleted
export const familyBudgetHistory = mysqlTable("familyBudgetHistory", {
  id: int("id").autoincrement().primaryKey(),
  familyId: varchar("familyId", { length: 64 }).notNull(),
  snapshot: text("snapshot").notNull(), // full JSON of familyBudget data
  savedBy: varchar("savedBy", { length: 64 }), // person name who triggered save
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type FamilyBudgetHistory = typeof familyBudgetHistory.$inferSelect;
export type InsertFamilyBudgetHistory = typeof familyBudgetHistory.$inferInsert;

// Bank / card / mail-order transactions ("Hareketler"). Imported via the
// scripts/import-transactions.ts CLI only; re-imports are idempotent thanks to
// the (familyId, source, externalRef) unique key.
export const transactions = mysqlTable(
  "transactions",
  {
    id: int("id").autoincrement().primaryKey(),
    familyId: varchar("familyId", { length: 64 }).notNull(),
    source: mysqlEnum("source", TRANSACTION_SOURCES).notNull(),
    externalRef: varchar("externalRef", { length: 128 }).notNull(),
    date: date("date", { mode: "string" }).notNull(),
    amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    counterparty: varchar("counterparty", { length: 255 }).notNull(),
    description: text("description").notNull(),
    category: varchar("category", { length: 64 }),
    paymentStatus: varchar("paymentStatus", { length: 32 }),
    orderNo: varchar("orderNo", { length: 64 }),
    matchedId: int("matchedId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  t => [
    uniqueIndex("transactions_family_source_ref_uq").on(
      t.familyId,
      t.source,
      t.externalRef
    ),
    index("transactions_family_date_idx").on(t.familyId, t.date),
  ]
);

export type Transaction = typeof transactions.$inferSelect;
export type InsertTransaction = typeof transactions.$inferInsert;
