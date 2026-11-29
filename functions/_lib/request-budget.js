// Each warm Pages isolate shares this rolling minute across search, routing and authentication.
// Store only the bounded, recent Cloudflare connection identifiers needed to apply the limit.
const WINDOW_MS = 60_000;
const recent = [];
let retryAt = 0;

function limited(until, now) {
  const error = new Error("OneMap request limit reached");
  error.retryAfter = Math.max(1, Math.ceil((until - now) / 1000));
  return error;
}

export async function fetchWithinBudget(client, url, options) {
  const now = Date.now();
  while (recent.length && recent[0].time <= now - WINDOW_MS) recent.shift();
  if (retryAt > now) throw limited(retryAt, now);
  if (recent.length >= 120) throw limited(recent[0].time + WINDOW_MS, now);
  const fromClient = recent.filter((entry) => entry.client === client);
  if (fromClient.length >= 30) throw limited(fromClient[0].time + WINDOW_MS, now);
  recent.push({ client, time: now });
  // workerd supports manual and follow. Never forward credentials to a redirect target.
  const response = await fetch(url, { ...options, redirect: "manual" });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new Error("Unexpected OneMap redirect");
  }
  if (response.status === 429) {
    const header = response.headers.get("Retry-After") || "";
    const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
    const wait = Number.isFinite(delay) ? Math.min(300_000, Math.max(1000, delay)) : WINDOW_MS;
    retryAt = Math.max(retryAt, Date.now() + wait);
    await response.body?.cancel();
    throw limited(retryAt, Date.now());
  }
  return response;
}
