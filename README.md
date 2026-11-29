# ERP Calculator

A lightweight Singapore commute planner, published at https://erp-commute-estimator.pages.dev.

## Plan a trip

A fresh visit defaults to **arrive by 9:00 am tomorrow**, in Singapore time. Search by postal code, building or street, select a matching address (or use the keyboard), and estimate. Current location, focused recent places, short address labels and swap reduce repeat entry. The primary time slider moves in fifteen-minute steps, with large −15/+15 controls. The precise date/time editor is collapsed by default. Vehicle, arrival buffer, timing flexibility and return-trip settings are optional. Changing timing after an estimate recalculates automatically using cached route geometry.

Results show departure/arrival times and decision cards comparing estimated ERP, drive time and the savings versus extra minutes. Near-identical same-price paths are consolidated only after ERP evaluation; the S$0 option remains visible. On mobile, explicit estimates collapse the form and show results before the map; adjusting the slider keeps the editor open. Timing comparisons are collapsed and respect the selected deadline and flexibility window (30 minutes by default). Suggested times can be applied without losing the selected route. Every estimate also searches for a **S$0 ERP route at the selected time**. Normal results appear first; a qualifying free option stays visible even if it is slower than the three usual alternatives. Outbound and return legs are searched separately. If none is found, the result says so clearly; a routing-service failure is reported separately. Choosing Share trip creates a link with the addresses, coordinates and timing in its URL fragment. Ordinary estimates keep these details out of the address bar. Both current and older shared links restore the trip and then clear the address bar. Recent locations are stored only in the browser; current geolocation is not added to that history.

## Saved trips and commute features

Save named commutes and Home/Work locations on the current device without an account. Saved trips restore addresses, vehicle, timing mode, arrival buffer, flexibility and return timing, then estimate for tomorrow. Saving is explicit and storage failures are reported.

The optional weekly panel prices the selected weekdays across the next seven calendar days using the same routes, times, vehicle and published holiday schedule, including return legs. It compares the selected cost with the fastest available options and qualifies dates beyond verified coverage. It does not request new routes for each day.

Google Maps links open directions between the selected endpoints. Google recalculates directions and may use a different route or incur different ERP; the interface states this next to the links. Route-provider and matching details are tucked away. Relevant gantries are shown by default; the all-island marker layer is optional.

## Architecture

- Plain HTML, CSS and ES modules; no frontend build framework or package installation required.
- `public/app.js`: interface, route rendering and directional gantry matching.
- `public/planner-utils.js`: Singapore dates and normalized address data.
- `public/lib/erp-engine.js`: indexed tariff/calendar calculations.
- `public/lib/route-presentation.js`: route decision grouping, navigation URLs and time stepping.
- `public/lib/commute-features.js`: explicit local saved trips and dated weekly estimates.
- `public/lib/route-candidates.js` validates provider geometry and durations, decodes polylines and ranks route candidates.
- `public/lib/route-service.js`: cancellable provider selection and bounded ten-minute route cache; retains the full candidate pool for ERP evaluation.
- `public/lib/zero-erp-search.js`: bounded, cancellable search that evaluates each candidate at its actual estimated crossing times.
- `public/lib/avoidance-provider.js`: shared Valhalla adapter with toll preference, directed road exclusions, request pacing and a geometry-only cache.
- `functions/api/search.js`: authenticated OneMap address search, validation and bounded cache.
- `functions/api/routes/onemap.js`: OneMap driving route proxy.
- `functions/_lib/onemap.js`: shared server-side token refresh and bounded requests.
- Leaflet and a 17-icon Lucide SVG sprite are served locally with their licenses under `public/vendor`.

The production Pages Functions reserve a permit in a shared D1 database before each outbound OneMap call, including authentication and retries. All instances share rolling 60-second limits of 30 calls per client IP and 120 in total. Cache hits use no permits. An upstream HTTP 429 sets a shared cooldown, and storage failure stops new upstream calls. One database row holds up to 120 timestamped, salted client tags and a UTC day counter. It contains no addresses or raw IPs.

The 40,000-permit daily limit leaves room under D1's free allowance of 100,000 rows written per UTC day, including an additional cooldown write for each admitted call. Rejections leave the row untouched. D1 allowances are shared with the rest of the Cloudflare account. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)

Slow routing providers are cancelled after usable alternatives arrive. The app caches route matching, calculates gantry details only when opened, rejects stale requests and keeps time calculations in Singapore time regardless of the visitor's timezone.

## S$0 ERP route search

The search checks all collected normal candidates before display pruning, then requests Valhalla alternatives with `use_tolls: 0`. That setting is only a preference: every result is checked against the same current ERP table and directional gantry matcher as the displayed routes. If charges remain, the search excludes the projected road crossing and its travel heading, then retries with updated exclusions. Inactive gantries do not need to be avoided. For arrive-by journeys, each candidate's departure is calculated from its own duration; return-trip candidates must fit the selected return schedule.

Each leg has a six-request, 18-second search budget. Public Valhalla requests are serialized and spaced by at least 1.1 seconds. Only geometry is cached; ERP is recalculated when the date, time, vehicle or mode changes. Timing/location changes cancel prior work and late responses cannot overwrite the new trip. No S$0 result is a proof that no free path exists: the result explicitly states that no option was found among checked routes, and notes incomplete searches. A S$0 label is an estimate under the published rates, not a live-traffic or toll guarantee.

Provider references: [Valhalla route API](https://valhalla.github.io/valhalla/api/route/api-reference/), [FOSSGIS public routing service](https://routing.openstreetmap.de/about.html). OneMap's normal driving routes remain preferred for quick initial results.

## Data and limitations

Rates were checked **29 November 2026**. The calculator selects rates by the Singapore date and time of each gantry crossing. School-holiday rates apply from **23 November to 31 December 2026**. ERP closes at 1 pm on New Year’s Eve and is free from **1 to 3 January 2027** for the public holiday and weekend. From **Monday 4 January**, the standard rates resume. The two announced rates per passenger car unit are S$5 on PIE at Kallang Bahru/Bendemeer from 08:30 to 09:00, and S$1 on northbound CTE before PIE from 17:00 to 17:30. The five-minute transitions for those changes remain provisional until OneMotoring publishes its detailed table. The dataset covers 78 locations, including 33 with active charges. [Rate sources and refresh instructions](data/SOURCES.md)

Travel times use public route geometry and exclude live traffic. The calculator estimates road direction and gantry crossing times, so actual charges may differ. Dates before 7 September 2026 use the September rates with a notice. Estimates flag conflicting official guidance for Hari Raya holiday eves. Charging locations follow LTA's tariff tables through the ERP 2 transition.

## Run and verify

```sh
npm run check
npm run build
wrangler d1 migrations apply ONEMAP_BUDGET --local
npm run dev
```

The validation scripts use Node 22.13 or newer with built-in SQLite. `dev` requires Wrangler 4 and serves on `http://127.0.0.1:4173`. Copy `.dev.vars.example` to `.dev.vars` and fill in local OneMap credentials for authenticated address/routing APIs; never commit credentials. `npm run serve` offers a static-only preview without Pages Functions.

Validation runs independent official-rate checks, geometry regressions against the shipped matcher, current-rate and crossing calculations, arrival/midnight and request-lifecycle tests, route cache/cancellation tests, mocked OneMap proxy/search tests, and dedicated zero-ERP search/provider/integration regressions (candidate diversity, exclusion retries, failures, arrival boundaries, return legs and stale completions). The tests use Node's built-in APIs and do not send real credentials.

## Deployment

The existing Cloudflare Pages project is `erp-commute-estimator`, production branch `main`, assets `public/`, Functions `functions/`.

Production uses the `ONEMAP_BUDGET` D1 binding from `wrangler.jsonc`. Apply database migrations before deploying Functions that use a new schema. Preview deployments have no production database binding.

Production OneMap secrets: `ONEMAP_EMAIL` and `ONEMAP_PASSWORD`. `ONEMAP_API_TOKEN` remains a fallback if refresh credentials are unavailable. Credentials never enter the browser.

```sh
npm run check
wrangler pages deploy public --project-name erp-commute-estimator --branch main
```

Preview environment secrets are separate from production. Verify search and routing in the destination environment. An authenticated Cloudflare Pages Direct Upload API deployment is also supported: compile the Pages Functions with Wrangler, upload assets using the project upload token, and deploy the matching manifest, worker and headers. Include the production D1 binding in the compiled Worker metadata.
