import { crossSiteResponse, jsonResponse, oneMapErrorResponse } from "../_lib/http.js";
import { fetchOneMapJson } from "../_lib/onemap.js";
import { normalizeOneMapResults } from "../../public/planner-utils.js";

const cache = new Map();
const CACHE_TTL = 60 * 60 * 1000;
const cacheHeaders = { "Cache-Control": "private, max-age=300" };

export async function onRequestGet({ request, env }) {
  const blocked = crossSiteResponse(request);
  if (blocked) return blocked;
  const query = (new URL(request.url).searchParams.get("q") || "").trim().replace(/\s+/g, " ");
  if (query.length < 3 || query.length > 120 || /[\u0000-\u001f]/.test(query)) {
    return jsonResponse({ error: "Enter between 3 and 120 characters." }, 400);
  }
  const key = query.toLowerCase();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return jsonResponse(hit.payload, 200, cacheHeaders);
  const url = new URL("https://www.onemap.gov.sg/api/common/elastic/search");
  url.search = new URLSearchParams({ searchVal: query, returnGeom: "Y", getAddrDetails: "Y", pageNum: "1" }).toString();
  try {
    const { response, payload } = await fetchOneMapJson(url, { env, request, timeoutMs: 5000 });
    if (!response.ok || !Array.isArray(payload?.results)) {
      return jsonResponse({ error: "Singapore address search is temporarily unavailable. Please try again." }, 503);
    }
    const result = { results: normalizeOneMapResults(payload, 8), source: "OneMap, Singapore Land Authority" };
    if (cache.size >= 100) cache.delete(cache.keys().next().value);
    cache.set(key, { payload: result, expiresAt: Date.now() + CACHE_TTL });
    return jsonResponse(result, 200, cacheHeaders);
  } catch (error) {
    return oneMapErrorResponse(error);
  }
}
