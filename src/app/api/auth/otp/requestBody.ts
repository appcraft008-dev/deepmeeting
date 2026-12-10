export async function readOtpRequest(request: Request) {
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const fetchSite = request.headers.get("sec-fetch-site");
  if (mediaType !== "application/json" || (fetchSite && fetchSite !== "same-origin")) return null;

  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
}
