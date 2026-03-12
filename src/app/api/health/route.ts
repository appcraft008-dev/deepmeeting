export const runtime = "nodejs";

export async function GET() {
  return Response.json({ ok: true, ts: Date.now() }, { status: 200 });
}
