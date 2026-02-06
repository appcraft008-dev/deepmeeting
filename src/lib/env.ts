import path from "node:path";
import dotenv from "dotenv";

// Load .env then .env.local (override) so both Next.js and worker share config.
const cwd = process.cwd();

dotenv.config({ path: path.join(cwd, ".env") });
dotenv.config({ path: path.join(cwd, ".env.local"), override: true });
