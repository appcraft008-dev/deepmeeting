import "./env";

import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Missing DATABASE_URL");

const adapter = new PrismaBetterSqlite3({ url });

// NOTE:
// We intentionally DO NOT cache PrismaClient on globalThis.
// Reason: during dev/migrations, the generated client schema can change while a long-lived worker is running,
// and global caching can keep an older client without new models (e.g. RepairPatch), causing runtime crashes.
export const prisma = new PrismaClient({ adapter });
