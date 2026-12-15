// Single place that joins the two category vocabularies:
//  - transaction categories: Turkish finance-ledger names (Kahya Finans
//    Defteri / kategoriler.py), e.g. "Market", "Kredi taksiti (Erste)"
//  - budget keys: shared/categories.ts CATEGORIES[].key, used by the plan JSON
//    (expenses[].category, budgetLimits[].category), e.g. "Yiyecek", "Konut"
// Anything without a clear budget home goes to "Diger" on purpose (no guessing).
import { CATEGORIES } from "./categories";

export const FALLBACK_BUDGET_KEY = "Diger";

/** Ledger (and demo) transaction category → budget key. Unlisted → "Diger". */
export const TRANSACTION_CATEGORY_TO_BUDGET_KEY: Readonly<
  Record<string, string>
> = {
  // Konut
  Kira: "Konut",
  "Konut: kira ve ev giderleri": "Konut",
  Enerji: "Konut",
  İnternet: "Konut",
  // Yiyecek
  Market: "Yiyecek",
  "Restoran ve fast food": "Yiyecek",
  "Kafe ve fırın": "Yiyecek",
  "Yemek siparişi": "Yiyecek",
  // Ulaşım (toplu taşıma, taksi, uçak, kiralık araç)
  "Toplu taşıma": "Ulasim",
  "Taksi ve Uber": "Ulasim",
  "Uçak bileti": "Ulasim",
  "Araç kiralama": "Ulasim",
  // Araba (kendi aracı)
  Yakıt: "Araba",
  "Otopark ve yol ücreti": "Araba",
  "Araç bakımı": "Araba",
  // Diğer budget keys
  Sağlık: "Saglik",
  Telefon: "Abonelik",
  "Dijital abonelik": "Abonelik",
  Drogeri: "KisiselBakim",
  Eğlence: "Eglence",
  Konaklama: "Tatil",
  "Trafik (tütün, gazete)": "Tabak",
  "Şans oyunları": "Loto",
  // Demo-only categories (server/demo/demoTransactions.ts)
  Faturalar: "Konut",
  Konut: "Konut",
  Ulaşım: "Ulasim",
  "Evcil Hayvan": "Porsuk",
};

/** Lowercase, strip diacritics and non-letters (same rule as CategoryPill.normalizeKey). */
function norm(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]/g, "");
}

const KEY_BY_NORM = new Map<string, string>();
for (const c of CATEGORIES) {
  KEY_BY_NORM.set(norm(c.key), c.key);
  KEY_BY_NORM.set(norm(c.label), c.key);
}

// Legacy plan category names still present in older plan JSON (mirrors the
// aliases CategoryPill renders).
const LEGACY_PLAN_ALIASES: Readonly<Record<string, string>> = {
  konutveev: "Konut",
  ev: "Konut",
  kira: "Konut",
  fatura: "Konut",
  faturalar: "Konut",
  elektrik: "Konut",
  internet: "Konut",
  gida: "Yiyecek",
  market: "Yiyecek",
  marketveyasam: "Yiyecek",
  kahve: "Yiyecek",
  restoran: "Yiyecek",
  yemekvedisari: "Yiyecek",
  eglencevesosyal: "Eglence",
  ulasimvearac: "Ulasim",
  toplutasima: "Ulasim",
  saglikvespor: "Saglik",
  dijitalabonelikler: "Abonelik",
  streaming: "Abonelik",
  kiyafet: "Giyim",
};

/** Budget key for a plan category string (expense / limit). Unknown → "Diger". */
export function budgetKeyForPlan(category: string | null | undefined): string {
  if (!category) return FALLBACK_BUDGET_KEY;
  const n = norm(category);
  return KEY_BY_NORM.get(n) ?? LEGACY_PLAN_ALIASES[n] ?? FALLBACK_BUDGET_KEY;
}

/**
 * App Store charges ("APPLE.COM/BILL") carry no app name; the ledger keeps the
 * original TRY amount in the description. These amounts were matched to
 * Apple receipt e-mails (Claude Max 6.999,99; Grok 875 / 1.749,99 / 6.299,99;
 * 9.999,99 per the owner an earlier Claude plan).
 */
const APPLE_CLAUDE = /apple\.com.?bill.*\b(6\.999,99|9\.999,99) TL/i;
const APPLE_GROK = /apple\.com.?bill.*\b(875,00|1\.749,99|6\.299,99) TL/i;

/** Turkish dotted/dotless I would otherwise defeat /i matching ("NETFLİX"). */
export function foldTr(text: string): string {
  return text.replace(/İ/g, "I").replace(/ı/g, "i");
}

/** Dijital abonelik rows paid to these go to the "AI" budget key. */
export const AI_MERCHANT_PATTERN = new RegExp(
  "anthropic|claude|openai|chatgpt|perplexity|cursor|midjourney|\\bgrok\\b|x\\.ai|" +
    APPLE_CLAUDE.source +
    "|" +
    APPLE_GROK.source,
  "i"
);

/**
 * Merchants a plan item can name directly (e.g. subcategory "Netflix").
 * Matched against transaction counterparty + description.
 */
export const KNOWN_MERCHANTS: readonly {
  key: string;
  label: string;
  pattern: RegExp;
}[] = [
  { key: "netflix", label: "Netflix", pattern: /netflix/i },
  { key: "spotify", label: "Spotify", pattern: /spotify/i },
  { key: "disney", label: "Disney+", pattern: /disney/i },
  { key: "youtube", label: "YouTube", pattern: /youtube/i },
  { key: "audible", label: "Audible", pattern: /audible/i },
  {
    key: "claude",
    label: "Claude",
    pattern: new RegExp("anthropic|claude|" + APPLE_CLAUDE.source, "i"),
  },
  { key: "chatgpt", label: "ChatGPT", pattern: /openai|chatgpt/i },
  { key: "perplexity", label: "Perplexity", pattern: /perplexity/i },
  { key: "cursor", label: "Cursor", pattern: /cursor/i },
  { key: "midjourney", label: "Midjourney", pattern: /midjourney/i },
  { key: "github", label: "GitHub", pattern: /github/i },
  {
    key: "grok",
    label: "Grok",
    pattern: new RegExp("\\bgrok\\b|x\\.ai|" + APPLE_GROK.source, "i"),
  },
];

/** Known merchant key for a free text (counterparty, description, plan name). */
export function merchantOf(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = foldTr(text);
  return KNOWN_MERCHANTS.find(m => m.pattern.test(t))?.key ?? null;
}

/**
 * Budget key for a transaction. `text` (counterparty + description) only
 * refines "Dijital abonelik": AI services go to "AI". Unknown → "Diger".
 */
export function budgetKeyForTransaction(
  category: string | null | undefined,
  text?: string | null
): string {
  if (!category) return FALLBACK_BUDGET_KEY;
  if (
    category === "Dijital abonelik" &&
    text &&
    AI_MERCHANT_PATTERN.test(foldTr(text))
  )
    return "AI";
  return (
    TRANSACTION_CATEGORY_TO_BUDGET_KEY[category] ??
    KEY_BY_NORM.get(norm(category)) ??
    FALLBACK_BUDGET_KEY
  );
}

// ── Plan item → which transactions count as its "actual" ─────

/**
 * Plan subcategory / item-name token (normalised, see norm) → ledger
 * categories. Lets e.g. "Araba | Sigorta" compare with "Sigorta" rows instead
 * of the whole Araba key (fuel). Tokens match whole words; a trailing "*"
 * also allows suffixes ("Sigortası"), used only where no other word shares
 * the stem (not "taksi" ↔ "taksit", "kira" ↔ "kiralama").
 */
const SUBCATEGORY_TO_LEDGER: readonly [string, readonly string[]][] = [
  ["sigorta*", ["Sigorta"]],
  ["versicherung*", ["Sigorta"]],
  ["kira", ["Kira", "Konut: kira ve ev giderleri"]],
  ["miete", ["Kira", "Konut: kira ve ev giderleri"]],
  ["strom", ["Enerji"]],
  ["elektrik*", ["Enerji"]],
  ["fernwarme", ["Enerji"]],
  ["dogalgaz*", ["Enerji"]],
  ["internet*", ["İnternet"]],
  ["glasfaser", ["İnternet"]],
  ["mobil", ["Telefon"]],
  ["telefon*", ["Telefon"]],
  ["yakit*", ["Yakıt"]],
  ["tankstelle*", ["Yakıt"]],
  ["otopark*", ["Otopark ve yol ücreti"]],
  ["parkpickerl", ["Otopark ve yol ücreti"]],
  ["vignette", ["Otopark ve yol ücreti"]],
  ["tamir", ["Araç bakımı"]],
  ["yikama", ["Araç bakımı"]],
  ["oamtc", ["Araç bakımı"]],
  ["wienerlinien", ["Toplu taşıma"]],
  ["taksi", ["Taksi ve Uber"]],
  ["ucak", ["Uçak bileti"]],
  ["apotheke*", ["Sağlık"]],
  ["doktor*", ["Sağlık"]],
  ["market*", ["Market"]],
  ["restoran*", ["Restoran ve fast food"]],
  ["lieferando", ["Yemek siparişi"]],
];

export type PlanMatcher =
  | { id: string; kind: "merchant"; merchant: string; label: string }
  | { id: string; kind: "ledger"; categories: readonly string[]; label: string }
  | { id: string; kind: "key"; key: string; label: string };

/**
 * How a plan expense finds its real spend, most specific first:
 *  1. item name names a known merchant (Netflix, Claude…) → that merchant
 *  2. item name maps to ledger categories (Sigorta, Kira, Strom…) → those
 *  3. otherwise the plan category's budget key
 */
export function planMatcher(item: {
  category: string;
  subcategory?: string | null;
}): PlanMatcher {
  const sub = item.subcategory ?? "";
  const merchant = merchantOf(sub);
  if (merchant) {
    const label = KNOWN_MERCHANTS.find(m => m.key === merchant)!.label;
    return { id: `m:${merchant}`, kind: "merchant", merchant, label };
  }
  // Whole words only ("Taksit" must not hit "taksi", "Automobil" not "mobil");
  // adjacent pairs too, so "Wiener Linien" meets "wienerlinien".
  const words = sub
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z]+/)
    .filter(Boolean);
  const terms = new Set(words);
  for (let i = 0; i + 1 < words.length; i++) terms.add(words[i] + words[i + 1]);
  if (terms.size > 0) {
    const hit = SUBCATEGORY_TO_LEDGER.find(([tok]) =>
      tok.endsWith("*")
        ? Array.from(terms).some(w => w.startsWith(tok.slice(0, -1)))
        : terms.has(tok)
    );
    if (hit) {
      const categories = hit[1];
      return {
        id: `l:${categories.join("|")}`,
        kind: "ledger",
        categories,
        label: categories[0],
      };
    }
  }
  const key = budgetKeyForPlan(item.category);
  return { id: `k:${key}`, kind: "key", key, label: key };
}
