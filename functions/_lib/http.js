export function jsonResponse(payload, status = 200, headers = {}) {
  return Response.json(payload, { status, headers: {
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin",
    Vary: "Sec-Fetch-Site",
    ...headers,
  } });
}

export function crossSiteResponse(request) {
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return jsonResponse({ error: "Cross-site requests are not allowed.", code: "cross_site_request_blocked" }, 403);
  }
}

export function oneMapErrorResponse(error) {
  if (error.code === "onemap_budget_unavailable") {
    return jsonResponse({ error: "OneMap is temporarily unavailable.", code: error.code }, 503, { "Retry-After": "5" });
  }
  if (error.retryAfter) {
    return jsonResponse({ error: "Too many requests. Please try again shortly.", code: "onemap_rate_limited" },
      429, { "Retry-After": String(error.retryAfter) });
  }
  return jsonResponse({ error: "OneMap is temporarily unavailable.", code: error.name === "AbortError" ? "onemap_timeout" : "onemap_unavailable" }, 504);
}
