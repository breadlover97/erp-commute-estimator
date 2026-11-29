import assert from "node:assert/strict";
import { onRequestGet as route } from "../functions/api/routes/onemap.js";
import { onRequestGet as search } from "../functions/api/search.js";

const env = { ONEMAP_API_TOKEN: "fixture-token" };
function context(path, client) {
  return { env, request: new Request(new URL(path, "https://example.test"), {
    headers: { "CF-Connecting-IP": client },
  }) };
}

const address = "/api/search?q=raffles";
const journey = "/api/routes/onemap?start=1.31,103.8&end=1.32,103.81";
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let now = originalNow();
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
    return Response.json(url.includes("/search") ? { results: [] } : { route_geometry: "fixture" });
  };
  assert.equal((await search(context(address, "client-a"))).status, 200);
  for (let i = 1; i < 30; i++) assert.equal((await route(context(journey, "client-a"))).status, 200);
  const limited = await route(context(journey, "client-a"));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal((await search(context(address, "client-a"))).status, 200, "Cached searches use no upstream capacity");
  assert.equal(calls, 30);
  for (let i = 0; i < 90; i++) assert.equal((await route(context(journey, "client-" + i))).status, 200);
  assert.equal((await search(context(address + "place", "new-client"))).status, 429, "Both endpoints share the isolate budget");
  assert.equal(calls, 120);
  now += 60_000;
  cooldown = true;
  const upstreamLimit = await route(context(journey, "client-a"));
  assert.equal(upstreamLimit.status, 429);
  assert.equal(upstreamLimit.headers.get("Retry-After"), "12");
  cooldown = false;
  assert.equal((await search(context(address + "place", "new-client"))).status, 429);
  assert.equal(calls, 121, "The isolate respects the provider cooldown");
  now += 12_000;
  assert.equal((await search(context(address + "place", "new-client"))).status, 200);
  redirect = true;
  const beforeRedirect = calls;
  assert.equal((await route(context(journey, "client-a"))).status, 504);
  assert.equal(calls, beforeRedirect + 1, "A redirect is rejected before a second credentialed request");
} finally {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
}
console.log("OneMap request budgets, cache hits and upstream retry handling passed");
