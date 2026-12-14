/**
 * Hardcoded sample transactions for demo.aileplan.uk (Lukas & Anna story,
 * see demoBudget.ts). Fully fictional — real family data never goes here.
 */
import type { TransactionItem } from "../transactions";

type Row = [string, number, string, string, string | null];

const ROWS: Row[] = [
  // date, amount, counterparty, description, category
  [
    "2026-05-30",
    -64.8,
    "BILLA DANKT",
    "Bezahlung Karte Billa 1070 Wien",
    "Market",
  ],
  [
    "2026-05-28",
    400,
    "Anna Freelance Kunde",
    "Rechnung 2026-05 Design",
    "Gelir",
  ],
  ["2026-05-25", 2300, "Demo Software GmbH", "Gehalt Mai 2026", "Gelir"],
  ["2026-05-22", -38.5, "Wiener Linien", "Jahreskarte Rate Mai", "Ulaşım"],
  ["2026-05-18", -27.9, "SPAR Neubau", "Bezahlung Karte SPAR", "Market"],
  ["2026-05-15", -89, "Wien Energie", "Strom + Gas Teilbetrag", "Faturalar"],
  ["2026-05-12", -15.99, "Streaming Demo", "Abo Mai", "Eğlence"],
  ["2026-05-08", -42.3, "Tierarzt Demo", "Cleo Impfung", "Evcil Hayvan"],
  [
    "2026-05-03",
    900,
    "Studienbeihilfe Demo",
    "Beihilfe + Nachhilfe Mai",
    "Gelir",
  ],
  ["2026-05-01", -950, "Hausverwaltung Demo", "Miete Mai 2026", "Konut"],
  [
    "2026-04-29",
    -71.2,
    "BILLA DANKT",
    "Bezahlung Karte Billa 1070 Wien",
    "Market",
  ],
  ["2026-04-25", 2300, "Demo Software GmbH", "Gehalt April 2026", "Gelir"],
  ["2026-04-20", -24, "Drogerie Demo", "Bezahlung Karte Drogerie", null],
  ["2026-04-15", -89, "Wien Energie", "Strom + Gas Teilbetrag", "Faturalar"],
  [
    "2026-04-03",
    900,
    "Studienbeihilfe Demo",
    "Beihilfe + Nachhilfe April",
    "Gelir",
  ],
  ["2026-04-01", -950, "Hausverwaltung Demo", "Miete April 2026", "Konut"],
];

export const DEMO_TRANSACTIONS: readonly TransactionItem[] = ROWS.map(
  ([date, amount, counterparty, description, category], i) => ({
    id: 9000 + i,
    source: "erste",
    date,
    amount,
    currency: "EUR",
    counterparty,
    description,
    category,
  })
);
