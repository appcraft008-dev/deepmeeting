import type { NextRequest } from "next/server";
import { exportLayout } from "./launchExport";

// Both formats read the same authorized source. A POST renders a temporary copy only.
export async function exportSource(req: NextRequest, meeting: {
  status: string; trialState: string | null;
  minutes: { minutesJson: unknown; briefText: string | null; minutesText: string };
}) {
  const params = req.nextUrl.searchParams;
  const summary = params.get("content") === "summary";
  const layout = exportLayout(params);
  const meta = meeting.minutes.minutesJson as { preview?: boolean; partialTranscript?: boolean } | null;
  if (meta?.preview || (meeting.trialState && meeting.trialState !== "USED") ||
      (meeting.status !== "DONE" && !meta?.partialTranscript) ||
      (summary && (!meeting.minutes.briefText || meeting.status !== "DONE"))) {
    return new Response("Document unavailable", { status: 409 });
  }
  let source = summary ? meeting.minutes.briefText! : meeting.minutes.minutesText;
  if (req.method === "POST") {
    if (req.headers.get("content-type")?.split(";")[0] !== "application/json" ||
        Number(req.headers.get("content-length")) > 3000000) return new Response(null,{status:400});
    const body = await req.json().catch(()=>null);
    if (typeof body?.content !== "string" || !body.content.trim() || body.content.length > 500000) {
      return new Response(null,{status:400});
    }
    source = body.content;
  }
  const minutesText = layout.stamps ? source : source.replace(/\{\{t:[\d.]+\}\}/g, "");
  return { minutesText, summary, layout };
}
