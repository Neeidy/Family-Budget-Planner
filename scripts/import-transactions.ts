/**
 * Hareketler içe aktarma (yalnız CLI; HTTP uç noktası yok).
 *
 *   DATABASE_URL=mysql://...@localhost:3306/viyana_budget_dev \
 *     pnpm tsx scripts/import-transactions.ts <dosya.json> --source erste|advanzia|garanti|akbank [--dry-run]
 *
 * - dotenv bilerek YÜKLENMEZ: DATABASE_URL açıkça verilmeli, yoksa .env'deki
 *   prod DB'ye düşülürdü.
 * - Hedef DB adı "_dev" ile bitmiyorsa hiçbir şey yazmadan çıkar; canlı DB'ye
 *   yazmak için adı açıkça verilmelidir: --prod-db <db adı> (sunucudaki adla aynı olmalı).
 * - Tekrar çalıştırmak satır sayısını değiştirmez (unique key + no-op upsert).
 */
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import {
  TRANSACTION_SOURCES,
  type TransactionSource,
} from "../shared/transactions";
import { getDb } from "../server/db";
import { FAMILY_ID } from "../server/routers";
import {
  countTransactions,
  insertTransactions,
  mapAdvanziaRow,
  mapAkbankRow,
  mapErsteRow,
  mapGarantiRow,
  type AdvanziaRow,
  type ErsteRow,
} from "../server/transactions";

function fail(msg: string): never {
  console.error(`[import] HATA: ${msg}`);
  process.exit(1);
}

function parseArgs(argv: string[]) {
  let file: string | undefined;
  let source: string | undefined;
  let dryRun = false;
  let prodDb: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--prod-db") prodDb = argv[++i];
    else if (a === "--source") source = argv[++i];
    else if (a.startsWith("--source=")) source = a.slice("--source=".length);
    else if (a === "--dry-run") dryRun = true;
    else if (!a.startsWith("--") && !file) file = a;
    else fail(`bilinmeyen argüman: ${a}`);
  }
  if (!file) fail("JSON dosya yolu gerekli");
  if (!source || !(TRANSACTION_SOURCES as readonly string[]).includes(source))
    fail(`--source ${TRANSACTION_SOURCES.join("|")} olmalı`);
  return { file, source: source as TransactionSource, dryRun, prodDb };
}

/** Only the DB name is ever printed — never the full URL. */
function targetDbName(url: string | undefined): string {
  if (!url) fail("DATABASE_URL verilmedi (bu betik .env okumaz)");
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    fail("DATABASE_URL çözümlenemedi");
  }
}

async function main() {
  const { file, source, dryRun, prodDb } = parseArgs(process.argv.slice(2));

  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(raw)) fail("JSON bir dizi olmalı");

  let rows;
  if (source === "erste") {
    rows = (raw as ErsteRow[]).map(r => mapErsteRow(FAMILY_ID, r));
  } else if (source === "akbank") {
    rows = (raw as AdvanziaRow[]).map(r => mapAkbankRow(FAMILY_ID, r));
  } else if (source === "garanti") {
    rows = (raw as AdvanziaRow[]).map(r => mapGarantiRow(FAMILY_ID, r));
  } else if (source === "advanzia") {
    rows = (raw as AdvanziaRow[]).map(r => mapAdvanziaRow(FAMILY_ID, r));
  } else {
    fail(`'${source}' kaynağı için eşleyici henüz yok`);
  }
  const uniqueKeys = new Set(rows.map(r => r.externalRef)).size;
  console.log(
    `[import] dosya satırı=${rows.length} tekil anahtar=${uniqueKeys}`
  );

  if (dryRun) {
    console.log("[import] --dry-run: veritabanına bağlanılmadı");
    return;
  }

  const dbName = targetDbName(process.env.DATABASE_URL);
  console.log(`[import] hedef DB=${dbName}`);
  const allowed = (n: string) =>
    n.endsWith("_dev") || (!!prodDb && n === prodDb);
  if (!allowed(dbName))
    fail(
      `hedef DB '_dev' ile bitmiyor ve --prod-db ile eşleşmiyor (${dbName}), durduruldu`
    );

  const db = await getDb();
  if (!db) fail("veritabanı bağlantısı kurulamadı");
  // Double-check against the server, not just the URL string.
  const res = (await db.execute(sql`SELECT DATABASE() AS db`)) as unknown as [
    Array<{ db: string }>,
  ];
  const serverDb = res[0]?.[0]?.db ?? "";
  if (serverDb !== dbName || !allowed(serverDb))
    fail(`sunucu DB adı beklenenden farklı (${serverDb}), durduruldu`);

  const before = await countTransactions(FAMILY_ID, source);
  await insertTransactions(rows);
  const after = await countTransactions(FAMILY_ID, source);
  console.log(
    `[import] ${source}: önce=${before} sonra=${after} eklenen=${after - before}`
  );
  if (after < uniqueKeys)
    fail(`DB'de ${after} satır var, dosyada ${uniqueKeys} tekil anahtar`);
}

main()
  .then(() => process.exit(0))
  .catch(err => {
    console.error("[import] HATA:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
