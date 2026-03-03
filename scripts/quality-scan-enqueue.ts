import "../src/lib/env";

import { enqueueQualityTasks } from "../src/lib/qualityScan";

async function main() {
  const meetingId = process.argv[2];
  if (!meetingId) {
    console.error("usage: tsx scripts/quality-scan-enqueue.ts <meetingId>");
    process.exit(1);
  }

  const res = await enqueueQualityTasks({ meetingId, segGapThresholdSec: 3, maxSegGapTasks: 25, maxNoWordsTasks: 40 });
  console.log(JSON.stringify({ ok: true, ...res }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
