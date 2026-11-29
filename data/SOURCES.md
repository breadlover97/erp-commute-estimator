# ERP dataset and refresh procedure

On **29 November 2026**, OneMotoring’s download page listed the September and school-holiday rate tables. Both PDFs matched the SHA-256 hashes in `sources.json`. The school-holiday table applies **23 November to 31 December 2026**, inclusive.

## Rates

- [OneMotoring full September rate table](https://onemotoring.lta.gov.sg/content/dam/onemotoring/Driving/ERP/ERP_rates_tables/2026.09.03-20260626-1PCU_ERP_Rates_Report.20260623170433.pdf): retained as `erp-rates.pdf`. All 294 nonblank cells on its first four pages are extracted. Repeated CBD tariffs are assigned to individual charging locations. Adjacent equal-price periods are merged into 158 equivalent intervals without losing the five-minute transition rates. Vehicle multipliers are on page 5: motorcycles 0.5, cars/taxis/light goods 1, heavy goods/small buses 1.5, very heavy goods/big buses 2.
- [OneMotoring full school-holiday table](https://onemotoring.lta.gov.sg/content/dam/onemotoring/Driving/ERP/ERP_rates_tables/2026.11.21-ERP%20Rates_23%20Nov%20to%2031%20Dec%202026.pdf): retained as `erp-rates-2026-11-23.pdf`. The parser reads all 264 nonblank cells. The 117 changes from the September table are represented by 70 dated intervals, including zero-charge periods and five-minute transitions. LTA's 12 locations correspond to 13 table columns because the southbound CTE set also uses the separate PIE slip road column (gantry 42).
- [LTA's 16 November rate announcement](https://www.lta.gov.sg/content/ltagov/en/newsroom/2026/11/news-releases/revised-erp-rates-from-23-nov-26.html): the holiday reductions expire on 31 December. Standard rates resume on 4 January, with announced increases to S$5 on PIE at Kallang Bahru/Bendemeer from 08:30 to 09:00 and S$1 on northbound CTE before PIE from 17:00 to 17:30. The calculator uses those two published half-hour amounts as provisional estimates until OneMotoring publishes the detailed January table.
- [LTA revision announced 31 August](https://www.lta.gov.sg/content/ltagov/en/newsroom/2026/8/news-releases/revised-erp-rates-from-7-september-2026.html): Orchard Cordon resumed weekday charging from 7 September across 11 locations. The detailed PDFs include S$0.50 periods from 11:00 to 11:05 and 18:55 to 19:00, with S$1 applying between them.
- [OneMotoring operating rules](https://onemotoring.lta.gov.sg/content/onemotoring/home/driving/ERP/ERP.html), page updated 21 November: ERP is free on Saturdays, Sundays and public holidays. Slot starts are inclusive and ends are exclusive. The Saturday columns in both PDFs are blank.

Detailed tariff tables cover 7 September to 31 December 2026. On 31 December, charging ends at 13:00. The free period continues through Friday 1 January (New Year’s Day), Saturday 2 January and Sunday 3 January under the published operating rules. The calculator starts projecting the restored weekday schedule at gantry crossings on Monday 4 January. [OneMotoring operating rules](https://onemotoring.lta.gov.sg/content/onemotoring/home/driving/ERP/ERP.html) · [MOM public holidays for 2027](https://www.mom.gov.sg/newsroom/press-releases/2026/0618-public-holidays-for-2027)

## Locations

- [OneMotoring ERP marker KML](https://onemotoring.lta.gov.sg/mapapp/kml/erp-kml/erp-kml-0.kml), downloaded 29 October: 78 official map markers.
- The builder reads the 106 **type P** ERP line features directly from the DataMall archive and projects their coordinates from SVY21 to WGS84. Other gantry types reuse ERP numbers. For each numbered marker, the builder uses the first matching ERP line in archive order. [September gantry shapefile](https://datamall.lta.gov.sg/content/dam/datamall/datasets/Geospatial/ERPGantry_Sep2026.zip) · [DataMall listing](https://datamall.lta.gov.sg/content/datamall/en/static-data.html)
- Every gantry with a positive published tariff has a marker: **33 active charging locations**, including all 11 Orchard entries. `isPriced` denotes a positive tariff somewhere in the current schedule; `groupId` also identifies published groups with no charge. Seven active CTE/KPE markers lack a matching numbered line in the geometry source; these retain authoritative KML coordinates and the existing direction-aware route approximation. No missing lines or direction values are invented.
- [LTA's September ERP 2 transition release](https://www.lta.gov.sg/content/ltagov/en/newsroom/2026/9/news-releases/new-road-markings-signs-erp-2-transition-oct-26.html) identifies 33 operational gantries. The calculator uses the published charging locations as gantry frames are removed during the transition.

Route matching is an estimate: map geometry, routing-provider road alignment, nearby parallel roads and estimated crossing time can affect results. Shared Orchard tariffs are kept as separate charging groups so distinct cordon entries are not automatically collapsed into a single charge. Expressway sets retain their published grouping.

## Calendar

`calendar.json` transcribes [MOM's published 2026 and 2027 holidays](https://www.mom.gov.sg/employment-practices/public-holidays), including observed Mondays, and supplies the same calendar to the actual runtime and tests. Confirmed 13:00 holiday-eve cutoffs include Chinese New Year, Deepavali, Christmas and New Year's Eve (including 31 December, previously missing).

**Source conflict:** OneMotoring's summary names Hari Raya Haji for the 13:00 eve cutoff, but its detailed operating-hours section names Hari Raya Puasa. Both sets of dates are recorded in `uncertainEveDates`, excluded from automatic free-ERP dates, and shown as standard-rate estimates with a warning after 13:00. This avoids silently asserting either conflicting rule is confirmed. Published holiday dates themselves are unaffected.

## Reproduce and update

Use Python to rebuild the dataset from the four checked-in source files. The website itself runs in the browser.

```sh
python3 -m venv .venv-data
.venv-data/bin/pip install -r scripts/requirements-data.txt
.venv-data/bin/python scripts/build-data.py
npm run validate:data
```

To download fresh copies of the four inputs, run `npm run fetch:gantries`. It checks the file signatures, byte counts and SHA-256 hashes before replacing any files.

1. Review the current OneMotoring and DataMall listings, latest LTA release, PDF pages and MOM calendar. For a new release, record the source filenames, URLs, byte counts, SHA-256 hashes, effective dates, verification date and expected rate-cell and ERP feature counts in `sources.json`. Set `generatedAt` to the release's generation timestamp so rebuilds reproduce the published metadata.
2. For the full January table, keep both earlier PDFs so historical trips still use their original schedules. Extract the new PDF with `extract_rate_cells` after checking column headers, gantry references, effective date and layout. Compare its full timetable against the September baseline and apply differences from the effective date, including zero-charge and five-minute intervals. Replace the two provisional January overrides at the same time, since an earlier matching override takes precedence in the engine.
3. Regenerate the dataset, update the verified coverage dates, source links, projection notices and client data version. Keep the checks for the December closure and 1–3 January. Replace the January half-hour expectations in `validate-calculations.mjs` with expectations taken from the published table and verify exact start and end boundaries. Run `npm run check` and `npm run build`.

`validate-data.mjs` checks source hashes, geographic coverage, non-overlapping time bands, holidays and independently read rates. `validate-calculations.mjs` exercises date changes, vehicle multipliers, route totals and holiday-eve cutoffs through the shared calculation engine.
