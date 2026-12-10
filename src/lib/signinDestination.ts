export function signinDestination(value: string | null) {
  const fallback = "/my-meetings";
  if (!value?.startsWith("/") || value.startsWith("//")) return fallback;

  const origin = "https://deepmeeting.invalid";
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.pathname.startsWith("//")) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
