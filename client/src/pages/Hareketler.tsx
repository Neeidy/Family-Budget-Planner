import { useDeferredValue, useMemo, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, Scale, Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useIsMobile } from "@/hooks/useMobile";
import { useFormatters } from "@/lib/useFormatters";
import { SummaryCard, EmptyState } from "@/components/design";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  TRANSACTION_SOURCES,
  summarize,
  type TransactionSource,
} from "@shared/transactions";

const ALL = "all";
const UNCATEGORIZED = "__none";

const SOURCE_LABEL: Record<TransactionSource, string> = {
  erste: "Erste Bank",
  mail: "E-posta siparişi",
  advanzia: "Advanzia kart",
  garanti: "Garanti kart (TL→EUR)",
  akbank: "Akbank hesap (TL→EUR)",
};

export default function Hareketler() {
  const { fm, fd, fMonthYear } = useFormatters();
  const isMobile = useIsMobile();

  const [month, setMonth] = useState<string | undefined>(undefined);
  const [source, setSource] = useState<string>(ALL);
  const [category, setCategory] = useState<string>(ALL);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());

  const { data, isLoading, isError } = trpc.transactions.list.useQuery(
    {
      month,
      source: source === ALL ? undefined : (source as TransactionSource),
      search: deferredSearch || undefined,
    },
    { placeholderData: keepPreviousData }
  );

  const items = data?.items ?? [];
  const categories = useMemo(
    () =>
      Array.from(
        new Set(items.map(i => i.category).filter((c): c is string => !!c))
      ).sort((a, b) => a.localeCompare(b, "tr")),
    [items]
  );
  const hasUncategorized = items.some(i => !i.category);

  const visible = useMemo(
    () =>
      category === ALL
        ? items
        : items.filter(i =>
            category === UNCATEGORIZED ? !i.category : i.category === category
          ),
    [items, category]
  );
  const totals = summarize(visible);

  const monthLabel = (m: string) => {
    const [y, mm] = m.split("-").map(Number);
    return fMonthYear(y, mm - 1);
  };
  // Noon avoids timezone day-shifts for plain YYYY-MM-DD dates.
  const dateLabel = (d: string) => fd(`${d}T12:00:00`);
  const amountColor = (a: number) =>
    a < 0 ? "var(--status-danger)" : "var(--accent-green)";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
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
          Hareketler
        </h1>
        <p
          style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 6 }}
        >
          Banka ve kart hareketleri (salt okunur)
        </p>
      </div>

      {/* Filters */}
      <div
        className="grid gap-2"
        style={{
          gridTemplateColumns: isMobile
            ? "1fr 1fr"
            : "minmax(160px, 200px) minmax(150px, 180px) minmax(150px, 180px) 1fr",
        }}
      >
        <Select
          value={data?.month ?? ""}
          onValueChange={v => {
            setMonth(v);
            setCategory(ALL);
          }}
          disabled={!data?.months.length}
        >
          <SelectTrigger aria-label="Ay" className="w-full">
            <SelectValue placeholder="Ay" />
          </SelectTrigger>
          <SelectContent>
            {(data?.months ?? []).map(m => (
              <SelectItem key={m} value={m}>
                {monthLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={source}
          onValueChange={v => {
            setSource(v);
            setCategory(ALL);
          }}
        >
          <SelectTrigger aria-label="Kaynak" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Tüm kaynaklar</SelectItem>
            {TRANSACTION_SOURCES.map(s => (
              <SelectItem key={s} value={s}>
                {SOURCE_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger
            aria-label="Kategori"
            className="w-full"
            style={isMobile ? { gridColumn: "1 / -1" } : undefined}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Tüm kategoriler</SelectItem>
            {categories.map(c => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
            {hasUncategorized && (
              <SelectItem value={UNCATEGORIZED}>Kategorisiz</SelectItem>
            )}
          </SelectContent>
        </Select>

        <div
          className="relative"
          style={isMobile ? { gridColumn: "1 / -1" } : undefined}
        >
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: "var(--text-tertiary)" }}
          />
          <Input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Karşı taraf veya açıklama ara"
            aria-label="Ara"
            maxLength={100}
            className="pl-9"
          />
        </div>
      </div>

      {/* Totals */}
      <div
        className="grid gap-3"
        style={{
          gridTemplateColumns: isMobile ? "1fr" : "repeat(3, minmax(0, 1fr))",
        }}
      >
        <SummaryCard
          label="Gelir"
          amount={fm(totals.income)}
          color="green"
          icon={<ArrowDownLeft size={14} />}
        />
        <SummaryCard
          label="Gider"
          amount={fm(Math.abs(totals.expense))}
          color="red"
          icon={<ArrowUpRight size={14} />}
        />
        <SummaryCard
          label="Net"
          amount={fm(totals.net)}
          color={totals.net < 0 ? "red" : "blue"}
          icon={<Scale size={14} />}
        />
      </div>
      {totals.transfer !== 0 && (
        <p className="text-xs text-muted-foreground">
          Kendi hesaplar arası aktarımlar (kart borcu ödemesi, Revolut, nakit
          yatırma) gelir/gidere sayılmadı: {fm(totals.transfer)}
        </p>
      )}

      {/* List */}
      {isError ? (
        <EmptyState emoji="⚠️" title="Hareketler yüklenemedi" />
      ) : isLoading ? (
        <div
          className="card"
          style={{ padding: 24, color: "var(--text-tertiary)" }}
        >
          Yükleniyor…
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          emoji="🧾"
          title="Hareket yok"
          description={
            data?.months.length
              ? "Bu filtrelere uyan hareket bulunamadı."
              : "Henüz içe aktarılmış hareket yok."
          }
        />
      ) : isMobile ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {visible.map(t => (
            <div
              key={t.id}
              className="card"
              style={{
                padding: "12px 14px",
                display: "flex",
                gap: 12,
                alignItems: "flex-start",
                justifyContent: "space-between",
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontWeight: 600,
                    fontSize: 14,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {t.counterparty || "—"}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text-tertiary)",
                    marginTop: 2,
                    overflowWrap: "anywhere",
                  }}
                >
                  {t.description}
                </div>
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    marginTop: 4,
                  }}
                >
                  {dateLabel(t.date)} · {SOURCE_LABEL[t.source]}
                  {t.category ? ` · ${t.category}` : ""}
                </div>
              </div>
              <div
                className="hero-num"
                style={{
                  fontWeight: 700,
                  fontSize: 15,
                  whiteSpace: "nowrap",
                  color: amountColor(t.amount),
                }}
              >
                {fm(t.amount)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card" style={{ padding: "4px 8px" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tarih</TableHead>
                <TableHead>Karşı taraf</TableHead>
                <TableHead>Açıklama</TableHead>
                <TableHead>Kategori</TableHead>
                <TableHead>Kaynak</TableHead>
                <TableHead className="text-right">Tutar</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map(t => (
                <TableRow key={t.id}>
                  <TableCell className="whitespace-nowrap">
                    {dateLabel(t.date)}
                  </TableCell>
                  {/* Text columns wrap (long bank refs included) so the
                      amount column stays inside the card at 1280px. */}
                  <TableCell
                    className="font-medium whitespace-normal"
                    style={{ maxWidth: 220, overflowWrap: "anywhere" }}
                  >
                    {t.counterparty || "—"}
                  </TableCell>
                  <TableCell
                    className="whitespace-normal"
                    style={{
                      color: "var(--text-secondary)",
                      maxWidth: 360,
                      overflowWrap: "anywhere",
                    }}
                  >
                    {t.description}
                  </TableCell>
                  <TableCell
                    className="whitespace-normal"
                    style={{ color: "var(--text-tertiary)", maxWidth: 160 }}
                  >
                    {t.category ?? "—"}
                  </TableCell>
                  <TableCell
                    className="whitespace-normal"
                    style={{ color: "var(--text-tertiary)", maxWidth: 140 }}
                  >
                    {SOURCE_LABEL[t.source]}
                  </TableCell>
                  <TableCell
                    className="text-right whitespace-nowrap hero-num"
                    style={{ fontWeight: 600, color: amountColor(t.amount) }}
                  >
                    {fm(t.amount)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
