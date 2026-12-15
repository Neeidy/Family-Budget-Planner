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

/** Budget key for a transaction category. Uncategorized / unknown → "Diger". */
export function budgetKeyForTransaction(
  category: string | null | undefined
): string {
  if (!category) return FALLBACK_BUDGET_KEY;
  return (
    TRANSACTION_CATEGORY_TO_BUDGET_KEY[category] ??
    KEY_BY_NORM.get(norm(category)) ??
    FALLBACK_BUDGET_KEY
  );
}
