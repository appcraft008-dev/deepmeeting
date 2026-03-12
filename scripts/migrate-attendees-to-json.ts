import "dotenv/config";
import path from "node:path";
import Database from "better-sqlite3";
import { parseAttendees } from "../src/lib/attendees";

function dbPathFromUrl(url: string): string {
  if (!url.startsWith("file:")) throw new Error(`Unsupported DATABASE_URL (expected file:): ${url}`);
  const p = url.slice("file:".length);
  // prisma uses file:./relative paths; resolve against cwd.
  return path.resolve(process.cwd(), p);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Missing DATABASE_URL");

  const dbPath = dbPathFromUrl(url);
  const db = new Database(dbPath);

  const rows = db
    .prepare("SELECT id, attendees, attendeesRaw FROM Meeting")
    .all() as Array<{ id: string; attendees: unknown; attendeesRaw: string | null }>;

  const update = db.prepare(
    "UPDATE Meeting SET attendees = ?, attendeesRaw = COALESCE(attendeesRaw, ?) WHERE id = ?",
  );

  let migrated = 0;
  let skipped = 0;

  for (const r of rows) {
    const att = r.attendees;
    const legacy = typeof att === "string" ? att : "";

    // Already migrated (JSON array string)
    if (typeof att === "string") {
      const t = att.trim();
      if (t.startsWith("[") && t.endsWith("]")) {
        skipped++;
        continue;
      }
    }

    const parsed = parseAttendees(legacy);
    update.run(JSON.stringify(parsed), legacy, r.id);
    migrated++;
  }

  db.close();

  console.log(
    JSON.stringify(
      {
        ok: true,
        total: rows.length,
        migrated,
        skipped,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
