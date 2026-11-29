import assert from "node:assert/strict";
import { onRequestGet as route } from "../functions/api/routes/onemap.js";
import { onRequestGet as search } from "../functions/api/search.js";
import { createBudgetDatabase } from "./d1-test-harness.mjs";

// Separate module instances have different in-memory state and share only the database.
const cold = await import("../functions/_lib/request-budget.js?fresh-worker");
let now = Date.UTC(2026, 10, 29, 12);
const database = createBudgetDatabase(() => now);
const env = { ONEMAP_API_TOKEN: "fixture-token", ONEMAP_BUDGET: database.binding };
function context(path, client, bindings = env) {
  return { env: bindings, request: new Request(new URL(path, "https://example.test"), {
    headers: { "CF-Connecting-IP": client },
  }) };
}
const address = "/api/search?q=raffles";
const journey = "/api/routes/onemap?start=1.31,103.8&end=1.32,103.81";
const freshRequest = (client) => cold.fetchWithinBudget(env, client, "https://fixture.invalid/route", {});
const row = () => database.sqlite.prepare("SELECT * FROM onemap_budget WHERE id = 1").get();
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let calls = 0;
let cooldown = false;
let redirect = false;
try {
  Date.now = () => now;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(options.redirect, "manual");
    if (redirect) return Response.redirect("https://elsewhere.invalid/");
    if (cooldown) return new Response(null, { status: 429, headers: { "Retry-After": "12" } });
    return Response.json(String(url).includes("/search") ? { results: [] } : { route_geometry: "fixture" });
  };
  assert.equal((await search(context(address, "client-a"))).status, 200);
  for (let i = 1; i < 29; i++) assert.equal((await route(context(journey, "client-a"))).status, 200);
  const raced = await Promise.allSettled([
    route(context(journey, "client-a")).then(result => result.status),
    freshRequest("client-a").then(result => result.status, error => error.retryAfter ? 429 : Promise.reject(error)),
  ]);
  assert.deepEqual(raced.map(result => result.value).sort(), [200, 429], "Only one worker takes the remaining client allowance");
  const limited = await route(context(journey, "client-a"));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal((await search(context(address, "client-a"))).status, 200, "Cached searches use no upstream capacity");
  assert.equal(calls, 30);
  assert.ok(!row().events.includes("client-a"), "The stored event window omits raw connection identifiers");

  for (let i = 0; i < 89; i++) assert.equal((await route(context(journey, "client-" + i))).status, 200);
  const reserve = await Promise.allSettled([freshRequest("first"), freshRequest("second")]);
  assert.equal(reserve.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(reserve.find(result => result.status === "rejected").reason.retryAfter, 60);
  assert.equal((await search(context(address + "place", "new-client"))).status, 429, "Both endpoints share the application limit");
  assert.equal(calls, 120);
  assert.equal(row().used, 120);
  assert.equal(JSON.parse(row().events).length, 120);

  now += 59_999;
  await assert.rejects(freshRequest("new-client"), error => error.retryAfter === 1, "The oldest slot is still reserved");
  now += 1;
  cooldown = true;
  const upstreamLimit = await route(context(journey, "client-a"));
  assert.equal(upstreamLimit.status, 429);
  assert.equal(upstreamLimit.headers.get("Retry-After"), "12");
  cooldown = false;
  await assert.rejects(freshRequest("new-client"), error => error.retryAfter === 12, "Fresh isolates honor the provider cooldown");
  assert.equal(calls, 121);
  now += 12_000;
  assert.equal((await search(context(address + "place", "new-client"))).status, 200);
  redirect = true;
  const beforeRedirect = calls;
  assert.equal((await route(context(journey, "client-a"))).status, 504);
  assert.equal(calls, beforeRedirect + 1, "A redirect is rejected before a second credentialed request");
  redirect = false;

  database.sqlite.exec("UPDATE onemap_budget SET used = 39999");
  await freshRequest("daily");
  const beforeDailyLimit = calls;
  assert.equal((await route(context(journey, "daily-other"))).status, 429);
  assert.equal(calls, beforeDailyLimit);
  now = Date.UTC(2026, 10, 30);
  await freshRequest("daily");
  assert.equal(row().used, 1, "The daily allowance resets at midnight UTC");
  assert.equal(database.sqlite.prepare("SELECT count(*) AS n FROM onemap_budget").get().n, 1);

  const beforeStorageFailure = calls;
  assert.equal((await route(context(journey, "client-a", { ONEMAP_API_TOKEN: "fixture" }))).status, 503);
  database.sqlite.exec("DROP TABLE onemap_budget");
  assert.equal((await route(context(journey, "client-a"))).status, 503);
  assert.equal(calls, beforeStorageFailure, "Missing or broken storage prevents upstream calls");
} finally {
  database.sqlite.close();
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
}
console.log("Shared OneMap budgets, concurrent admissions, UTC rollover, cooldown and unavailable storage validated");
