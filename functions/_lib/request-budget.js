const MINUTE = 60_000;
const DAY = 86_400_000;
const DAILY_ALLOWANCE = 40_000;
// Only denials can be reused locally. Every admitted call still visits the shared row.
const globalBlocks = new WeakMap();
const DB_NOW = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

// D1 supplies the clock and commits each decision on the primary. The revision
// check prevents two isolates from admitting requests against the same snapshot.
const READ = `SELECT revision, salt, events, day, used, retry_at, ${DB_NOW} AS now
  FROM onemap_budget WHERE id = 1`;
const RESERVE = `UPDATE onemap_budget SET
  events = json_insert(?, '$[#]', json_array(${DB_NOW}, ?)),
  day = ?, used = ?, revision = revision + 1
  WHERE id = 1 AND revision = ? AND CAST(unixepoch() / 86400 AS INTEGER) = ?`;
const COOLDOWN = `UPDATE onemap_budget SET retry_at = ${DB_NOW} + ?, revision = revision + 1
  WHERE id = 1 AND retry_at < ${DB_NOW} + ?`;

function limited(waitMs) {
  return Object.assign(new Error("OneMap request limit reached"), {
    retryAfter: Math.max(1, Math.ceil(waitMs / 1000)),
  });
}

function blockAll(db, waitMs) {
  const until = Date.now() + waitMs;
  globalBlocks.set(db, Math.max(globalBlocks.get(db) || 0, until));
  return limited(waitMs);
}

function unavailable() {
  return Object.assign(new Error("OneMap quota service unavailable"), { code: "onemap_budget_unavailable" });
}

async function clientTag(salt, client) {
  // The private random prefix prevents offline enumeration of the short-lived IP tags.
  const bytes = new TextEncoder().encode(salt + ":" + client);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest, 0, 16), (v) => v.toString(16).padStart(2, "0")).join("");
}

async function reserve(db, client, signal) {
  if (!db) throw unavailable();
  const localWait = (globalBlocks.get(db) || 0) - Date.now();
  if (localWait > 0) throw limited(localWait);
  let tag;
  for (let attempt = 0; attempt < 5; attempt++) {
    signal?.throwIfAborted();
    const row = await db.prepare(READ).first();
    if (!row) throw unavailable();
    const day = Math.floor(row.now / DAY);
    const used = day === row.day ? row.used : 0;
    if (row.retry_at > row.now) throw blockAll(db, row.retry_at - row.now);
    if (used >= DAILY_ALLOWANCE) throw blockAll(db, (day + 1) * DAY - row.now);
    const recent = JSON.parse(row.events).filter(([time]) => time > row.now - MINUTE);
    if (recent.length >= 120) throw blockAll(db, recent[0][0] + MINUTE - row.now);
    tag ??= await clientTag(row.salt, client);
    const fromClient = recent.filter(([, key]) => key === tag);
    if (fromClient.length >= 30) throw limited(fromClient[0][0] + MINUTE - row.now);
    signal?.throwIfAborted();
    const result = await db.prepare(RESERVE)
      .bind(JSON.stringify(recent), tag, day, used + 1, row.revision, day).run();
    if (result.meta.changes === 1) return;
  }
  // Another request won every attempt. Never dispatch without a recorded permit.
  throw limited(1000);
}

export async function fetchWithinBudget(env, client, url, options) {
  const db = env.ONEMAP_BUDGET;
  try {
    await reserve(db, client, options.signal);
  } catch (error) {
    if (error.retryAfter || options.signal?.aborted) throw error;
    throw unavailable();
  }
  options.signal?.throwIfAborted();
  // workerd supports manual and follow. Never forward credentials to a redirect target.
  const response = await fetch(url, { ...options, redirect: "manual" });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new Error("Unexpected OneMap redirect");
  }
  if (response.status === 429) {
    const header = response.headers.get("Retry-After") || "";
    const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
    const wait = Number.isFinite(delay) ? Math.min(300_000, Math.max(1000, delay)) : MINUTE;
    await response.body?.cancel();
    // Compare against D1 time so a slower or later response never shortens a longer cooldown.
    try {
      await db.prepare(COOLDOWN).bind(wait, wait).run();
    } catch {
      throw unavailable();
    }
    throw blockAll(db, wait);
  }
  return response;
}
