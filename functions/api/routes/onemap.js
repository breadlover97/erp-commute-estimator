import { crossSiteResponse, jsonResponse, oneMapErrorResponse } from "../../_lib/http.js";
import { isSingaporePoint } from "../../../public/planner-utils.js";
import { fetchOneMapJson } from "../../_lib/onemap.js";

const ONEMAP_ROUTE_ENDPOINT = "https://www.onemap.gov.sg/api/public/routingsvc/route";
export async function onRequestGet({ request, env }) {
  const blocked = crossSiteResponse(request);
  if (blocked) return blocked;
  const url = new URL(request.url);
  const start = parseCoordinatePair(url.searchParams.get("start"));
  const end = parseCoordinatePair(url.searchParams.get("end"));
  if (!start || !end) {
    return jsonResponse({ error: "Provide valid latitude,longitude pairs.", code: "invalid_coordinates" }, 400);
  }
  if (![start, end].every(isSingaporePoint)) {
    return jsonResponse({ error: "OneMap routing only supports Singapore.", code: "outside_singapore" }, 400);
  }
  const routeUrl = new URL(ONEMAP_ROUTE_ENDPOINT);
  routeUrl.search = new URLSearchParams({ start: `${start.lat},${start.lng}`, end: `${end.lat},${end.lng}`, routeType: "drive" });
  try {
    const { response, payload } = await fetchOneMapJson(routeUrl, { env, request });
    if (!response.ok || !payload || payload.error) {
      return jsonResponse({ error: "OneMap could not calculate this route.", code: payload?.code || "onemap_route_failed" }, response.status >= 400 ? response.status : 502);
    }
    return jsonResponse(payload, 200);
  } catch (error) {
    return oneMapErrorResponse(error);
  }
}

function parseCoordinatePair(value) {
  if (!value || !/^[+-]?\d+(?:\.\d+)?,[+-]?\d+(?:\.\d+)?$/.test(value)) return null;
  const [lat, lng] = value.split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
