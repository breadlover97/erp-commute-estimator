import io
import json
import re
import zipfile
from datetime import date, datetime, timedelta
from html import unescape
from pathlib import Path, PurePosixPath
from xml.etree import ElementTree as ET

import shapefile
from pypdf import PdfReader
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
PUBLIC_DATA_DIR = ROOT / "public" / "data"

GROUP_LABELS = {
    "59": "Upper Boon Keng Road near Lorong 1 Geylang",
    "43,44": "Dunearn Road eastbound after Dunkirk Avenue",
    "58": "Geylang Bahru westbound after Geylang Bahru Terrace",
    "70": "Geylang Road westbound before Kallang River",
    "57": "Kallang Bahru from PIE",
    "40,71": "Bendemeer Road southbound after Woodsville Interchange / Woodsville Tunnel",
    "39": "Thomson Road southbound after Toa Payoh Rise",
    "56": "Lorong 6 Toa Payoh from Braddell Road",
    "55": "Upper Bukit Timah Road southbound after Hume Avenue",
    "36": "AYE before Alexandra Road towards City",
    "52,53,74": "Citybound AYE after Jurong Town Hall / Clementi Avenue 6 / Clementi Avenue 2",
    "41": "AYE after North Buona Vista towards Tuas",
    "54": "BKE between Dairy Farm Road and PIE",
    "31,33,34": "CTE after Braddell Road / Serangoon Road / Balestier slip road",
    "68": "CTE slip road to PIE (Changi) / Serangoon Road",
    "35": "CTE between Ang Mo Kio Avenue 1 and Braddell Road",
    "46,67": "Northbound CTE after PIE / before Braddell Road",
    "51": "CTE northbound between Jalan Bahagia and PIE",
    "30": "ECP towards City",
    "73": "ECP eastbound before KPE",
    "80": "KPE slip road into citybound ECP",
    "50": "KPE southbound after Defu Flyover",
    "90,91": "MCE westbound before exits to Central Boulevard and Maxwell Road",
    "92,93": "MCE eastbound after Maxwell Road / Marina Boulevard",
    "32,45": "PIE after Kallang Bahru exit / slip road into Bendemeer Road",
    "37,38": "PIE eastbound after Adam Road / Mount Pleasant slip road",
    "42": "PIE slip road into CTE",
    "65": "PIE westbound before Eunos Link",
}

GROUP_DIRECTIONS = {
    "43,44": 90,
    "58": 270,
    "70": 270,
    "40,71": 180,
    "39": 180,
    "55": 180,
    "36": 90,
    "52,53,74": 90,
    "41": 270,
    "31,33,34": 180,
    "35": 180,
    "46,67": 0,
    "51": 0,
    "30": 270,
    "73": 90,
    "50": 180,
    "90,91": 270,
    "92,93": 90,
    "32,45": 270,
    "37,38": 90,
    "65": 270,
}

# CBD rows share tariffs, but entering at separate gantries is charged separately.
# Do not deduplicate all of Orchard as if it were an expressway gantry set.
CBD_GROUPS = {
    "1": "Victoria Street", "2": "Nicoll Highway", "9": "Bencoolen Street",
    "10": "Queen Street", "11": "North Bridge Road", "16": "Beach Road",
    "17": "Temasek Boulevard", "18": "Republic Boulevard", "23": "River Valley Road",
    "3": "Eu Tong Sen Street", "5": "Lim Teck Kim Road", "6": "Anson Road",
    "7": "Tanjong Pagar Road", "19": "Havelock Road / Clemenceau Avenue",
    "20": "Havelock Road / CTE exit", "24": "Merchant Road / Clemenceau Avenue",
    "25": "Merchant Road / CTE exit", "28": "Central Boulevard",
    "29": "MCE westbound slip road towards Maxwell Road", "72": "Sheares Avenue towards Sheares Link",
    "4": "Orchard Link", "12": "Oxley Road", "13": "Orchard Road",
    "14": "Orchard Turn", "15": "Killiney Road", "21": "Buyong Road",
    "22": "Kramat Road", "26": "Clemenceau Avenue", "27": "Cairnhill Road",
    "47": "Orchard Road at YMCA", "49": "Fort Canning Tunnel", "48": "Handy Road",
    "61": "New Bridge Road", "62": "South Bridge Road",
    "64": "Fullerton Road southbound", "69": "Bayfront Avenue southbound",
    "60": "Eu Tong Sen Street at Central", "63": "Fullerton Road northbound",
    "66": "Bayfront Avenue northbound",
}
GROUP_LABELS.update(CBD_GROUPS)
PDF_REFERENCES = {
    "Refer to 1": ["1", "2", "9", "10", "11", "16", "17", "18", "23"],
    "Refer to 2": ["3", "5", "6", "7", "19", "20", "24", "25", "28", "29", "72"],
    "Refer to 3": ["4", "12", "13", "14", "15", "21", "22", "26", "27"],
}


def text_items(page):
    items = []

    def visitor(text, cm, tm, font_dict, font_size):
        clean = " ".join(text.split())
        if clean:
            items.append({"x": round(tm[4], 2), "y": round(tm[5], 2), "text": clean})

    page.extract_text(visitor_text=visitor)
    return items


def extract_rate_cells(source):
    """Extract every nonblank rate cell, failing closed if the PDF layout changes."""
    reader = PdfReader(DATA_DIR / source["file"])
    effective_date = datetime.fromisoformat(source["effectiveFrom"]).strftime("%d %b %Y")
    if len(reader.pages) != 5 or effective_date not in reader.pages[0].extract_text():
        raise ValueError("Review the new source PDF and update its expected effective date/layout first")
    rates = {}
    source_cell_count = 0
    for page_number in range(4):
        items = text_items(reader.pages[page_number])
        header_y = 685 if page_number < 2 else 663
        columns = [item for item in items if item["y"] == header_y and (
            re.fullmatch(r"\d+(?:,\d+)*", item["text"]) or item["text"] in PDF_REFERENCES
        )]
        columns.sort(key=lambda item: item["x"])
        expected_columns = 14 if page_number < 2 else 28
        if len(columns) != expected_columns:
            raise ValueError(f"Unexpected columns on PDF page {page_number + 1}")
        rows = {item["y"]: item for item in items
                if re.fullmatch(r"\d{2}:\d{2} - \d{2}:\d{2}", item["text"])}
        for amount_item in (item for item in items if item["text"].startswith("$")):
            row = rows.get(amount_item["y"])
            if not row:
                raise ValueError(f"Unmatched amount row on PDF page {page_number + 1}")
            column = min(columns, key=lambda item: abs(item["x"] - amount_item["x"]))
            if abs(column["x"] - amount_item["x"]) > 16:
                raise ValueError(f"Unmatched amount column on PDF page {page_number + 1}")
            if page_number < 2 and columns.index(column) >= 7:
                raise ValueError("Saturday rates added: update the calculation engine before publishing")
            start, end = row["text"].split(" - ")
            amount = float(amount_item["text"].removeprefix("$"))
            group_ids = (PDF_REFERENCES.get(column["text"], column["text"].split(","))
                         if page_number < 2 else [column["text"]])
            for group_id in group_ids:
                if group_id not in GROUP_LABELS:
                    raise ValueError(f"Unmapped rate group: {group_id}")
                slot = (group_id, start, end)
                if slot in rates:
                    raise ValueError(f"Duplicate rate cell: {slot}")
                rates[slot] = amount
            source_cell_count += 1
    if source_cell_count != source["rateCellCount"]:
        raise ValueError(f"{source['file']}: expected {source['rateCellCount']} rate cells, extracted {source_cell_count}")
    return rates


def compact_rates(cells):
    # Adjacent equal-price intervals are equivalent and need no extra runtime lookup.
    compact = []
    for (group_id, start, end), amount in sorted(cells.items()):
        previous = compact[-1] if compact else None
        if previous and previous["groupId"] == group_id and previous["amount"] == amount and previous["end"] == start:
            previous["end"] = end
        else:
            compact.append({"groupId": group_id, "start": start, "end": end, "amount": amount})
    return compact


def strip_markup(value):
    return re.sub(r"\s+", " ", re.sub(r"<.*?>", " ", unescape(value))).strip()


def read_gantry_lines(source):
    lines_by_gantry = {}
    count = 0
    with zipfile.ZipFile(DATA_DIR / source["file"]) as archive:
        shapes = [PurePosixPath(name) for name in archive.namelist() if PurePosixPath(name).name == "Gantry.shp"]
        if len(shapes) != 1:
            raise ValueError("Expected one Gantry.shp in the DataMall archive")
        shape = shapes[0]
        components = {
            ext: io.BytesIO(archive.read(str(shape.with_suffix(f".{ext}"))))
            for ext in ("shp", "shx", "dbf")
        }
        projection = archive.read(str(shape.with_suffix(".prj"))).decode()
        transform = Transformer.from_crs(projection, "EPSG:4326", always_xy=True)
        with shapefile.Reader(**components) as reader:
            for item in reader.iterShapeRecords():
                # Other gantry types reuse ERP numbers. Keep the first matching ERP line.
                if item.record["TYP_CD"] != "P":
                    continue
                count += 1
                gantry_no = re.sub(r"^OS0*(\d+)$", r"\1", item.record["GNTRY_NUM"] or "")
                if gantry_no in {"", "UNK"} or gantry_no in lines_by_gantry:
                    continue
                line = []
                for x, y in item.shape.points:
                    lon, lat = transform.transform(x, y)
                    line.append([round(lat, 8), round(lon, 8)])
                lines_by_gantry[gantry_no] = line
    if count != source["erpFeatureCount"]:
        raise ValueError(
            f"{source['file']}: expected {source['erpFeatureCount']} ERP line features, found {count}"
        )
    return lines_by_gantry


def child_text(element, local_name):
    for child in element.iter():
        if child.tag == local_name or child.tag.endswith(f"}}{local_name}"):
            return child.text or ""
    return ""


def build_gantries(active_group_ids, kml_path, lines_by_gantry):
    gantry_to_group = {}
    for group_id in GROUP_LABELS:
        for number in group_id.split(","):
            gantry_to_group[number] = group_id

    gantries = []
    kml_root = ET.parse(kml_path).getroot()
    for placemark in kml_root.findall(".//{*}Placemark"):
        name_text = strip_markup(child_text(placemark, "name"))
        number_match = re.search(r"\((\d+)\)\s*$", name_text)
        if not number_match:
            continue
        gantry_no = number_match.group(1)
        location_label = re.sub(r"\s*\(\d+\)\s*$", "", name_text).strip()
        coordinate_text = child_text(placemark, "coordinates").strip()
        lon, lat, *_ = [float(part) for part in coordinate_text.split(",")]
        group_id = gantry_to_group.get(gantry_no)
        gantries.append(
            {
                "id": f"gantry-{gantry_no}",
                "gantryNo": gantry_no,
                "rawGantryNo": gantry_no,
                "uniqueId": None,
                "groupId": group_id,
                "label": GROUP_LABELS.get(group_id, location_label),
                "directionDegrees": GROUP_DIRECTIONS.get(group_id),
                "center": [round(lat, 8), round(lon, 8)],
                "line": lines_by_gantry.get(gantry_no, []),
                "isPriced": group_id in active_group_ids,
            }
        )
    return gantries


def main():
    groups = [
        {"id": group_id, "label": label, "gantryNos": group_id.split(",")}
        for group_id, label in GROUP_LABELS.items()
    ]
    manifest = json.loads((DATA_DIR / "sources.json").read_text())
    sources = manifest["sources"]
    calendar = json.loads((DATA_DIR / "calendar.json").read_text())
    standard = sources["oneMotoringErpRatesPdf"]
    holiday = sources["oneMotoringHolidayRatesPdf"]
    standard_cells = extract_rate_cells(standard)
    holiday_cells = extract_rate_cells(holiday)
    rates = compact_rates(standard_cells)
    # Both PDFs use the same time bands. A blank holiday cell overrides a charge with zero.
    changed_cells = {
        slot: holiday_cells.get(slot, 0)
        for slot in standard_cells.keys() | holiday_cells.keys()
        if holiday_cells.get(slot, 0) != standard_cells.get(slot, 0)
    }
    adjustments = [
        {**rate, "fromDate": holiday["effectiveFrom"], "toDate": holiday["effectiveThrough"],
         "reason": "December school-holiday rate"}
        for rate in compact_rates(changed_cells)
    ]
    adjustments += [
        {**rate, "estimated": True, "reason": "LTA's announced January rate (half-hour estimate)"}
        for rate in sources["ltaNovember2026Revision"]["announcedRates"]
    ]
    # The detailed table ends on 31 December. The New Year holiday and
    # weekend that follow also have confirmed zero charges.
    verified_through = date.fromisoformat(holiday["effectiveThrough"])
    january_start = min(date.fromisoformat(rate["fromDate"]) for rate in sources["ltaNovember2026Revision"]["announcedRates"])
    while verified_through + timedelta(days=1) < january_start:
        following = verified_through + timedelta(days=1)
        if following.weekday() < 5 and following.isoformat() not in calendar["publicHolidays"]:
            break
        verified_through = following
    active_group_ids = {rate["groupId"] for rate in rates + adjustments if rate["amount"] > 0}
    payload = {
        "meta": {
            "generatedAt": manifest["generatedAt"],
            "verifiedOn": manifest["verifiedOn"],
            "ratesEffectiveFrom": standard["effectiveFrom"],
            "ratesVerifiedThrough": verified_through.isoformat(),
            "nextReviewNote": "From 4 January 2027 the calculator uses standard rates and LTA’s two announced increases. The detailed five-minute rates for those changes are pending.",
            "vehicleClass": "Passenger cars, taxis and light goods vehicles",
            "baseRateSource": "Standard rates from 7 September 2026",
            "holidayRateSource": "School-holiday rates from 23 November to 31 December 2026",
            "latestAdjustmentSource": "LTA's November review and announced January increases",
            "gantrySource": "OneMotoring ERP markers retrieved 29 October 2026; LTA DataMall September 2026 ERP gantry geometry",
            "sourceLinks": {key: source["url"] for key, source in sources.items()},
            "notes": [
                "All published weekday rates, including Orchard, and exact five-minute transition bands are included.",
                "Saturdays, Sundays and published Singapore public holidays have no ERP charges under this verified schedule.",
                "Holiday-eve closure is applied at 13:00 for New Year, Chinese New Year, Deepavali and Christmas; conflicting LTA guidance on Hari Raya eves is flagged.",
                "Orchard gantries share a tariff but are separate charging locations; expressway gantry sets are counted once per trip.",
                "Routes and crossing times are estimates. Physical gantry removal does not establish removal of an ERP charging location.",
                "School-holiday rates end on 31 December 2026. ERP is free on the 1 January public holiday and the 2–3 January weekend.",
                "Projections from 4 January 2027 use standard rates and LTA's two announced increases. The revised time slots use half-hour estimates until LTA publishes the detailed table.",
            ],
        },
        "calendar": calendar,
        "groups": groups,
        "gantries": build_gantries(
            active_group_ids, DATA_DIR / sources["oneMotoringErpKml"]["file"],
            read_gantry_lines(sources["ltaGantryGeoJson"]),
        ),
        "baseRates": rates,
        "adjustments": adjustments,
    }
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    (PUBLIC_DATA_DIR / "erp-data.json").write_text(json.dumps(payload, indent=2) + "\n")
    print(
        f"wrote public/data/erp-data.json with {len(payload['gantries'])} gantries, "
        f"{len(payload['baseRates'])} base rates, {len(payload['adjustments'])} adjustments"
    )


if __name__ == "__main__":
    main()
