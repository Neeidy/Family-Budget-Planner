import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useActuals } from "@/hooks/useActuals";
import { useIsMobile } from "@/hooks/useMobile";
import {
  categoryChanges,
  monthKeyOf,
  pctChange,
  prevMonthKey,
} from "@shared/actuals";
import { FALLBACK_BUDGET_KEY } from "@shared/categoryMap";
import { TabBar, CategoryPill } from "@/components/design";
import {
  LineAreaChart,
  DonutChart,
  BarChart,
} from "@/components/design/charts";
import {
  getCategoryMeta,
  getLocalizedCategoryName,
} from "@/components/design/CategoryPill";
import { useFormatters } from "@/lib/useFormatters";
import { usePersistedTab } from "@/lib/usePersistedTab";

const TABS = ["Aylık Karşılaştırma", "Analitik"] as const;
type Tab = (typeof TABS)[number];

const RANGES = ["Bu Ay", "Geçen Ay", "3 Ay", "6 Ay", "1 Yıl", "Tümü"] as const;
type Range = (typeof RANGES)[number];

// ── PageHeader ────────────────────────────────────────────────
function PageHeader({
  range,
  onRangeChange,
}: {
  range: Range;
  onRangeChange: (r: Range) => void;
}) {
  const { t } = useTranslation();
  const rangeLabels: Record<Range, string> = {
    "Bu Ay": t("raporlar.period.this_month"),
    "Geçen Ay": t("raporlar.period.last_month"),
    "3 Ay": t("raporlar.period.3m"),
    "6 Ay": t("raporlar.period.6m"),
    "1 Yıl": t("raporlar.period.1y"),
    Tümü: t("raporlar.period.all"),
  };
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        flexWrap: "wrap",
        gap: 12,
      }}
    >
      <div>
        <h1
          style={{
            fontSize: "clamp(1.5rem, 3.5vw, 2rem)",
            fontWeight: 700,
            letterSpacing: "-0.02em",
            margin: 0,
            color: "var(--text-primary)",
          }}
        >
          {t("raporlar.title")}
        </h1>
        <p
          style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 6 }}
        >
          {t("raporlar.subtitle")}
        </p>
      </div>
      <div
        style={{
          display: "flex",
          gap: 4,
          padding: 4,
          background: "var(--bg-elevated)",
          borderRadius: 999,
          flexWrap: "wrap",
        }}
      >
        {RANGES.map(r => (
          <button
            key={r}
            type="button"
            onClick={() => onRangeChange(r)}
            style={{
              padding: "6px 12px",
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 600,
              border: "none",
              background: r === range ? "var(--accent-green)" : "transparent",
              color:
                r === range ? "oklch(0.15 0.03 155)" : "var(--text-secondary)",
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            {rangeLabels[r]}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── HeroCard ───────────────────────────────────────────────────
function HeroCard({
  label,
  value,
  delta,
}: {
  label: string;
  value: string;
  delta?: { value: string; positive: boolean };
}) {
  return (
    <div
      style={{
        background: "var(--bg-surface)",
        borderRadius: "var(--r-lg)",
        boxShadow: "var(--shadow-card)",
        padding: 28,
      }}
    >
      <div className="section-label">{label}</div>
      <div
        className="hero-num"
        style={{
          fontSize: "clamp(2.25rem, 4.5vw, 3rem)",
          fontWeight: 700,
          marginTop: 8,
          lineHeight: 1.05,
          color: "var(--text-primary)",
        }}
      >
        {value}
      </div>
      {delta && (
        <span
          className="pill"
          style={{
            background: delta.positive
              ? "var(--accent-green-soft)"
              : "color-mix(in oklch, var(--status-danger) 15%, transparent)",
            color: delta.positive
              ? "var(--accent-green)"
              : "var(--status-danger)",
            fontSize: 11,
            fontWeight: 700,
            padding: "3px 9px",
            marginTop: 8,
          }}
        >
          {delta.value}
        </span>
      )}
    </div>
  );
}

// ── Real data window (bank transactions) ──────────────────────
/** Consecutive YYYY-MM keys ending at `last`: `count` of them, or back to `from`. */
function monthsUpTo(last: string, count: number, from?: string): string[] {
  const out: string[] = [];
  let m = last;
  while (out.length < count && (!from || m >= from)) {
    out.unshift(m);
    m = prevMonthKey(m);
  }
  return out;
}

function useReportWindow(range: Range) {
  const actuals = useActuals();
  return useMemo(() => {
    const focus = actuals.focusMonth;
    const count =
      range === "Bu Ay" || range === "Geçen Ay"
        ? 1
        : range === "3 Ay"
          ? 3
          : range === "6 Ay"
            ? 6
            : 12;
    const last = range === "Geçen Ay" ? prevMonthKey(focus) : focus;
    const window =
      range === "Tümü"
        ? monthsUpTo(last, 240, actuals.months[0]?.month ?? last)
        : monthsUpTo(last, count);
    const inWindow = new Set(window);
    const summary = new Map(actuals.months.map(m => [m.month, m]));
    const byKey = new Map<string, number>();
    // "Diğer" broken down by ledger category, so the catch-all is explainable.
    const other = new Map<string, number>();
    for (const r of actuals.categories) {
      if (!inWindow.has(r.month)) continue;
      byKey.set(r.budgetKey, (byKey.get(r.budgetKey) ?? 0) + r.expense);
      if (r.budgetKey === FALLBACK_BUDGET_KEY) {
        const k = r.category ?? "Kategorisiz";
        other.set(k, (other.get(k) ?? 0) + r.expense);
      }
    }
    const byCategory = Array.from(byKey.entries()).sort((a, b) => b[1] - a[1]);
    return {
      window,
      last,
      prev: prevMonthKey(last),
      income: (m: string) => summary.get(m)?.income ?? 0,
      expense: (m: string) => Math.abs(summary.get(m)?.expense ?? 0),
      net: (m: string) => summary.get(m)?.net ?? 0,
      byCategory,
      otherBreakdown: Array.from(other.entries()).sort((a, b) => b[1] - a[1]),
      /** The window ends in the running calendar month (partial data). */
      lastIsPartial: last === monthKeyOf(new Date()),
      categories: actuals.categories,
      isLoading: actuals.isLoading,
    };
  }, [actuals, range]);
}

function monthShortLabel(m: string, fMonthShort: (m0: number) => string) {
  return fMonthShort(Number(m.slice(5, 7)) - 1);
}

// ── AYLIK KARŞILAŞTIRMA TAB ────────────────────────────────────
function AylikTab({ range }: { range: Range }) {
  const { t } = useTranslation();
  const { fm, fMonthShort } = useFormatters();
  const w = useReportWindow(range);

  const xLabels = w.window.map(m => monthShortLabel(m, fMonthShort));
  const incomeSeries = w.window.map((m, i) => ({ x: i, y: w.income(m) }));
  const expenseSeries = w.window.map((m, i) => ({ x: i, y: w.expense(m) }));

  const avgExpense =
    w.window.reduce((s, m) => s + w.expense(m), 0) /
    Math.max(1, w.window.length);
  const deltaPct = pctChange(w.expense(w.last), w.expense(w.prev));

  // Category change: last month of the window vs the month before it.
  const changes = useMemo(
    () => categoryChanges(w.categories, w.last, w.prev),
    [w]
  );
  const topIncrease = changes
    .filter(c => c.current > c.previous)
    .sort((a, b) => b.current - b.previous - (a.current - a.previous))[0];
  const spentLast = changes.filter(c => c.current > 0);
  const lowCat = spentLast[spentLast.length - 1];
  const byCategory = w.byCategory;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <HeroCard
        label={t("raporlar.avg_monthly_spend_label")}
        value={fm(avgExpense)}
        delta={
          deltaPct === null
            ? undefined
            : {
                value:
                  t("raporlar.delta_vs_last_month", {
                    dir: deltaPct >= 0 ? "↑" : "↓",
                    pct: Math.abs(deltaPct).toFixed(1),
                  }) + (w.lastIsPartial ? " (ay devam ediyor)" : ""),
                positive: deltaPct < 0,
              }
        }
      />

      {/* Income vs Expense trend */}
      <div
        style={{
          background: "var(--bg-surface)",
          borderRadius: "var(--r-lg)",
          boxShadow: "var(--shadow-card)",
          padding: 24,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <div className="section-label">
            {t("raporlar.income_vs_expense_trend")}
          </div>
          <div
            style={{
              display: "flex",
              gap: 12,
              fontSize: 11,
              color: "var(--text-tertiary)",
            }}
          >
            <span
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: "var(--accent-green)",
                }}
              />
              Gelir
            </span>
            <span
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: "var(--status-danger)",
                }}
              />
              Gider
            </span>
          </div>
        </div>
        <div style={{ overflowX: "auto" }}>
          <LineAreaChart
            width={Math.max(640, w.window.length * 80)}
            height={280}
            series={[
              {
                color: "var(--accent-green)",
                data: incomeSeries,
                label: t("dashboard.summary.income"),
              },
              {
                color: "var(--status-danger)",
                data: expenseSeries,
                label: t("dashboard.summary.expense"),
              },
            ]}
            xLabels={xLabels}
          />
        </div>
        <div
          style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 8 }}
        >
          Banka ve kart hareketlerinden; kendi hesaplar arası aktarımlar hariç.
        </div>
      </div>

      {/* Top vs low category (last month vs previous) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 16,
        }}
      >
        <DeltaCard
          label={t("raporlar.top_increasing_category")}
          cat={topIncrease?.budgetKey}
          amount={topIncrease?.current ?? 0}
          pct={topIncrease?.pct ?? null}
          partial={w.lastIsPartial}
        />
        <DeltaCard
          label={t("raporlar.least_spent_category")}
          cat={lowCat?.budgetKey}
          amount={lowCat?.current ?? 0}
          pct={lowCat?.pct ?? null}
          partial={w.lastIsPartial}
        />
      </div>

      {/* Top 5 categories bar */}
      <div
        style={{
          background: "var(--bg-surface)",
          borderRadius: "var(--r-lg)",
          boxShadow: "var(--shadow-card)",
          padding: 24,
        }}
      >
        <div className="section-label" style={{ marginBottom: 16 }}>
          {t("raporlar.top_5_categories")}
        </div>
        <BarChart
          height={280}
          groups={byCategory.slice(0, 5).map(([cat, val]) => {
            const meta = getCategoryMeta(cat);
            return {
              label: getLocalizedCategoryName(cat, t),
              bars: [
                {
                  color: meta.colorVar,
                  value: val,
                  max: byCategory[0]?.[1] ?? 1,
                },
              ],
            };
          })}
        />
      </div>
    </div>
  );
}

function DeltaCard({
  label,
  cat,
  amount,
  pct,
  partial,
}: {
  label: string;
  cat?: string;
  amount: number;
  /** % change vs previous month; null = no spend last month. */
  pct: number | null;
  /** Month still running: the change compares a partial month. */
  partial?: boolean;
}) {
  const { t } = useTranslation();
  const { fm } = useFormatters();
  const down = pct !== null && pct < 0;
  return (
    <div
      style={{
        background: "var(--bg-surface)",
        borderRadius: "var(--r-lg)",
        boxShadow: "var(--shadow-card)",
        padding: 20,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div className="section-label">{label}</div>
      {cat ? (
        <CategoryPill cat={cat} />
      ) : (
        <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>
          {t("raporlar.no_data")}
        </div>
      )}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
        }}
      >
        <span
          className="hero-num"
          style={{
            fontSize: 22,
            fontWeight: 700,
            color: "var(--text-primary)",
          }}
        >
          {fm(amount)}
        </span>
        {cat && (
          <span
            className="pill"
            style={{
              background: down
                ? "var(--accent-green-soft)"
                : "color-mix(in oklch, var(--status-danger) 15%, transparent)",
              color: down ? "var(--accent-green)" : "var(--status-danger)",
              fontSize: 11,
              fontWeight: 700,
              padding: "3px 8px",
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
            }}
          >
            {pct === null ? (
              "yeni"
            ) : (
              <>
                {down ? (
                  <ArrowDown style={{ width: 11, height: 11 }} />
                ) : (
                  <ArrowUp style={{ width: 11, height: 11 }} />
                )}
                %{Math.abs(pct).toFixed(0)}
              </>
            )}
          </span>
        )}
      </div>
      {cat && partial && (
        <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
          Geçen aya göre (ay devam ediyor)
        </div>
      )}
    </div>
  );
}

// ── ANALİTİK TAB ───────────────────────────────────────────────
function AnalitikTab({ range }: { range: Range }) {
  const { t } = useTranslation();
  const { fm, fMonthShort } = useFormatters();
  const mobile = !!useIsMobile();
  const w = useReportWindow(range);

  const byCategory = w.byCategory;
  const totalSpent = byCategory.reduce((s, [, v]) => s + v, 0);

  const slices = byCategory.map(([cat, val]) => {
    const meta = getCategoryMeta(cat);
    return { value: val, color: meta.colorVar, label: getLocalizedCategoryName(cat, t) };
  });

  const top5 = byCategory.slice(0, 5);
  const monthsInWindow = Math.max(1, w.window.length);

  // Net savings trend: cumulative real net (income − expense) per month.
  const xLabels = w.window.map(m => monthShortLabel(m, fMonthShort));
  let running = 0;
  const savingsSeries = w.window.map((m, i) => {
    running += w.net(m);
    return { x: i, y: running };
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <HeroCard
        label="SEÇİLEN ARALIKTA TOPLAM HARCAMA"
        value={fm(totalSpent)}
      />

      {/* Donut + top 5 list */}
      <div
        style={{
          background: "var(--bg-surface)",
          borderRadius: "var(--r-lg)",
          boxShadow: "var(--shadow-card)",
          padding: mobile ? 16 : 24,
          display: "grid",
          gridTemplateColumns: mobile ? "minmax(0, 1fr)" : "auto minmax(0, 1fr)",
          justifyItems: mobile ? "center" : undefined,
          gap: mobile ? 16 : 24,
          alignItems: "center",
        }}
        className="rapor-donut-grid"
      >
        <div
          className="section-label"
          style={{ gridColumn: "1 / -1", marginBottom: 4, justifySelf: "start" }}
        >
          {t("raporlar.category_distribution")}
        </div>
        <DonutChart
          slices={
            slices.length > 0
              ? slices
              : [{ value: 1, color: "var(--bg-tint)", label: "—" }]
          }
          size={200}
          centerText={
            <div>
              <div
                style={{
                  fontSize: 11,
                  color: "var(--text-tertiary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                }}
              >
                Toplam
              </div>
              <div
                className="hero-num"
                style={{
                  fontSize: 18,
                  fontWeight: 700,
                  color: "var(--text-primary)",
                  marginTop: 4,
                }}
              >
                {fm(totalSpent)}
              </div>
            </div>
          }
        />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
            width: "100%",
            minWidth: 0,
          }}
        >
          {top5.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>
              {t("raporlar.no_data")}
            </div>
          ) : (
            top5.map(([cat, val], i) => {
              const pct = totalSpent > 0 ? (val / totalSpent) * 100 : 0;
              const meta = getCategoryMeta(cat);
              return (
                <div
                  key={cat}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: mobile ? 8 : 12,
                    minWidth: 0,
                  }}
                >
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      flexShrink: 0,
                      borderRadius: 6,
                      background: `color-mix(in oklch, ${meta.colorVar} 18%, transparent)`,
                      color: meta.colorVar,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    {i + 1}
                  </span>
                  <CategoryPill cat={cat} size="sm" />
                  <div
                    style={{
                      flex: 1,
                      minWidth: 24,
                      height: 6,
                      background: "var(--bg-tint)",
                      borderRadius: 999,
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        height: "100%",
                        background: meta.colorVar,
                        borderRadius: 999,
                      }}
                    />
                  </div>
                  <span
                    className="hero-num"
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: "var(--text-primary)",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    {fm(val)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* "Diğer" breakdown — top ledger categories inside the catch-all key */}
      {w.otherBreakdown.length > 0 && (
        <div
          style={{
            background: "var(--bg-surface)",
            borderRadius: "var(--r-lg)",
            boxShadow: "var(--shadow-card)",
            padding: mobile ? 16 : 24,
          }}
        >
          <div className="section-label" style={{ marginBottom: 4 }}>
            DİĞER'İN KIRILIMI
          </div>
          <div
            style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 12 }}
          >
            Bütçe kategorisine eşlenmeyen harcamalar: {fm(byCategory.find(([k]) => k === "Diger")?.[1] ?? 0)}
            {totalSpent > 0 &&
              ` (toplamın %${Math.round(((byCategory.find(([k]) => k === "Diger")?.[1] ?? 0) / totalSpent) * 100)})`}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {w.otherBreakdown.slice(0, 6).map(([cat, val]) => (
              <div
                key={cat}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                  fontSize: 13,
                  minWidth: 0,
                }}
              >
                <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{cat}</span>
                <span className="hero-num" style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                  {fm(val)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Net savings trend */}
      <div
        style={{
          background: "var(--bg-surface)",
          borderRadius: "var(--r-lg)",
          boxShadow: "var(--shadow-card)",
          padding: 24,
        }}
      >
        <div className="section-label" style={{ marginBottom: 16 }}>
          {t("raporlar.net_savings_trend")}
        </div>
        <div style={{ overflowX: "auto" }}>
          <LineAreaChart
            width={Math.max(640, w.window.length * 80)}
            height={240}
            series={[
              {
                color: "var(--owner-yigit)",
                data: savingsSeries,
                label: t("dashboard.summary.savings"),
              },
            ]}
            xLabels={xLabels}
          />
        </div>
        <div
          style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 8 }}
        >
          Seçili dönemde birikimli net (gelir − gider), banka hareketlerinden.
        </div>
      </div>

      {/* Monthly category bars: average per month in the window */}
      <div
        style={{
          background: "var(--bg-surface)",
          borderRadius: "var(--r-lg)",
          boxShadow: "var(--shadow-card)",
          padding: 24,
        }}
      >
        <div className="section-label" style={{ marginBottom: 16 }}>
          {t("raporlar.monthly_category_distribution")}
        </div>
        <BarChart
          height={260}
          groups={top5.map(([cat, val]) => {
            const meta = getCategoryMeta(cat);
            return {
              label: getLocalizedCategoryName(cat, t),
              bars: [
                {
                  color: meta.colorVar,
                  value: val / monthsInWindow,
                  max: (top5[0]?.[1] ?? 1) / monthsInWindow,
                },
              ],
            };
          })}
        />
      </div>
    </div>
  );
}

// ── Page entry ────────────────────────────────────────────────
export default function Raporlar() {
  const { t } = useTranslation();
  const [tab, setTab] = usePersistedTab<Tab>(
    "tab:raporlar",
    "Aylık Karşılaştırma",
    TABS
  );
  const [range, setRange] = useState<Range>("3 Ay");
  const tabLabels = [
    t("raporlar.tab.monthly_comparison"),
    t("raporlar.tab.analytics"),
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader range={range} onRangeChange={setRange} />
      <TabBar
        tabs={[...TABS]}
        labels={tabLabels}
        active={tab}
        onChange={nextTab => setTab(nextTab as Tab)}
      />

      {tab === "Aylık Karşılaştırma" && <AylikTab range={range} />}
      {tab === "Analitik" && <AnalitikTab range={range} />}
    </div>
  );
}
