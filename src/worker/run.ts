import { processOnce } from "./processOnce";

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  while (true) {
    try {
      const did = await processOnce();
      if (!did) await sleep(1500);
    } catch (e) {
      console.error("worker error", e);
      await sleep(3000);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
