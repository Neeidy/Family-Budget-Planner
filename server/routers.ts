import { systemRouter } from "./_core/systemRouter";
import { guestSafeProcedure, router } from "./_core/trpc";
import { familyAuthRouter } from "./familyAuthRouter";
import {
  getFamilyBudget,
  saveFamilyBudget,
  listFamilyBudgetHistory,
  getFamilyBudgetSnapshot,
} from "./db";
import { DEMO_FAMILY_BUDGET } from "./demo/demoBudget";
import { DEMO_TRANSACTIONS } from "./demo/demoTransactions";
import {
  filterForAggregation,
  listForAggregation,
  listFromItems,
  listTransactions,
  type AggregateFilter,
} from "./transactions";
import {
  TRANSACTION_SOURCES,
  expenseByMonthCategory,
  summarizeByMonth,
} from "../shared/transactions";
import { z } from "zod";
import { TRPCError } from "@trpc/server";

// Sabit aile ID - sadece bu aile kullanıyor, giriş gerektirmez
export const FAMILY_ID = "uk-family-budget-2026";

// JSON array validation helper — max 100KB, must be valid JSON array
const jsonArrayString = z
  .string()
  .max(100_000, "Alan çok büyük")
  .refine(s => {
    try {
      const parsed = JSON.parse(s);
      return Array.isArray(parsed);
    } catch {
      return false;
    }
  }, "Geçerli JSON dizisi olmalı");

const monthString = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Ay YYYY-AA olmalı");

const aggregateInput = z
  .object({
    source: z.enum(TRANSACTION_SOURCES).optional(),
    from: monthString.optional(),
    to: monthString.optional(),
  })
  .optional();

/** Demo never reaches the DB: aggregates come from DEMO_TRANSACTIONS only. */
async function aggregationRows(demoMode: boolean, filter: AggregateFilter) {
  if (demoMode) return filterForAggregation(DEMO_TRANSACTIONS, filter);
  return await listForAggregation(FAMILY_ID, filter);
}

export const appRouter = router({
  system: systemRouter,
  familyAuth: familyAuthRouter,
  // Yeni aile bazlı budget - aile şifresi gerektirir.
  // Demo subdomain (ctx.isGuest) için: queries DEMO_FAMILY_BUDGET döndürür,
  // mutations FORBIDDEN. Read-only showcase.
  familyBudget: router({
    get: guestSafeProcedure.query(async ({ ctx }) => {
      if (ctx.demoMode) return DEMO_FAMILY_BUDGET;
      return await getFamilyBudget(FAMILY_ID);
    }),
    save: guestSafeProcedure
      .input(
        z.object({
          incomes: jsonArrayString,
          expenses: jsonArrayString,
          debts: jsonArrayString,
          annualPayments: jsonArrayString,
          budgetLimits: jsonArrayString,
          savingsGoals: jsonArrayString,
          installments: jsonArrayString.optional().default("[]"),
          expectedUpdatedAt: z.string().datetime().nullable(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const result = await saveFamilyBudget(
          FAMILY_ID,
          {
            incomes: input.incomes,
            expenses: input.expenses,
            debts: input.debts,
            annualPayments: input.annualPayments,
            budgetLimits: input.budgetLimits,
            savingsGoals: input.savingsGoals,
            installments: input.installments,
          },
          input.expectedUpdatedAt,
          ctx.family?.person ?? null
        );

        if ("conflict" in result) {
          console.warn("[conflict]", {
            expectedUpdatedAt: input.expectedUpdatedAt,
            serverUpdatedAt: result.serverUpdatedAt,
          });
          throw new TRPCError({
            code: "CONFLICT",
            message: "Veriler başka bir cihazdan değiştirildi",
          });
        }
        return result;
      }),
    getUpdatedAt: guestSafeProcedure.query(async ({ ctx }) => {
      if (ctx.demoMode) return DEMO_FAMILY_BUDGET.updatedAt;
      const data = await getFamilyBudget(FAMILY_ID);
      return data ? data.updatedAt : null;
    }),
    history: router({
      list: guestSafeProcedure.query(async ({ ctx }) => {
        if (ctx.demoMode) return [];
        return await listFamilyBudgetHistory(FAMILY_ID);
      }),
      get: guestSafeProcedure
        .input(z.object({ id: z.number().int().positive() }))
        .query(async ({ input, ctx }) => {
          if (ctx.demoMode) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Demo modunda yedek geçmişi yok",
            });
          }
          const snap = await getFamilyBudgetSnapshot(FAMILY_ID, input.id);
          if (!snap)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Snapshot bulunamadı",
            });
          return snap;
        }),
      restore: guestSafeProcedure
        .input(
          z.object({
            id: z.number().int().positive(),
            expectedUpdatedAt: z.string().datetime().nullable(),
          })
        )
        .mutation(async ({ input, ctx }) => {
          const snap = await getFamilyBudgetSnapshot(FAMILY_ID, input.id);
          if (!snap)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Snapshot bulunamadı",
            });

          let restoredData: Record<string, string>;
          try {
            restoredData = JSON.parse(snap.snapshot);
          } catch {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Snapshot verisi bozuk, geri yüklenemedi",
            });
          }

          const result = await saveFamilyBudget(
            FAMILY_ID,
            {
              incomes: restoredData.incomes ?? "[]",
              expenses: restoredData.expenses ?? "[]",
              debts: restoredData.debts ?? "[]",
              annualPayments: restoredData.annualPayments ?? "[]",
              budgetLimits: restoredData.budgetLimits ?? "[]",
              savingsGoals: restoredData.savingsGoals ?? "[]",
              installments: restoredData.installments ?? "[]",
            },
            input.expectedUpdatedAt,
            ctx.family?.person ?? null
          );

          if ("conflict" in result) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "Geri yüklenemedi, veri başka cihazdan değişti",
            });
          }
          return result;
        }),
    }),
  }),
  // Hareketler — read-only. Import happens via scripts/import-transactions.ts
  // (CLI), there is deliberately no mutation / HTTP import endpoint.
  // Demo subdomain gets DEMO_TRANSACTIONS and never reaches the DB.
  transactions: router({
    list: guestSafeProcedure
      .input(
        z
          .object({
            month: z
              .string()
              .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Ay YYYY-AA olmalı")
              .optional(),
            source: z.enum(TRANSACTION_SOURCES).optional(),
            search: z.string().max(100).optional(),
          })
          .optional()
      )
      .query(async ({ input, ctx }) => {
        const filter = input ?? {};
        if (ctx.demoMode) return listFromItems(DEMO_TRANSACTIONS, filter);
        return await listTransactions(FAMILY_ID, filter);
      }),
    // Month → income / expense / net / transfer (transfers kept apart).
    monthlySummary: guestSafeProcedure
      .input(aggregateInput)
      .query(async ({ input, ctx }) =>
        summarizeByMonth(await aggregationRows(ctx.demoMode, input ?? {}))
      ),
    // Month × ledger category spend, each row tagged with its budget key.
    categoryTotals: guestSafeProcedure
      .input(aggregateInput)
      .query(async ({ input, ctx }) =>
        expenseByMonthCategory(await aggregationRows(ctx.demoMode, input ?? {}))
      ),
  }),
});

export type AppRouter = typeof appRouter;
