const SINGAPORE_OFFSET_MS = 8 * 60 * 60 * 1000;

export function singaporeDateValue(date = new Date()) {
  return new Date(date.getTime() + SINGAPORE_OFFSET_MS).toISOString().slice(0, 10);
}

export function singaporeClock(date) {
  return new Date(date.getTime() + SINGAPORE_OFFSET_MS).toISOString().slice(11, 16);
}

export function singaporeDateTime(date, time = "00:00") {
  return new Date(`${date}T${time}:00+08:00`);
}

export function relativeSingaporeDate(days, now = new Date()) {
  return singaporeDateValue(new Date(now.getTime() + days * 86400000));
}

export function defaultTripTiming(now = new Date()) {
  return { date: relativeSingaporeDate(1, now), time: "09:00", mode: "arrive" };
}

export function isSingaporePoint(point) {
  return Number.isFinite(point?.lat) && Number.isFinite(point?.lng)
    && point.lat >= 1.13 && point.lat <= 1.49 && point.lng >= 103.58 && point.lng <= 104.12;
}

export function displayTime(clock) {
  const [hour, minute] = clock.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
}

export function normalizeOneMapResults(payload, limit = 5) {
  if (!Array.isArray(payload?.results) || limit <= 0) return [];
  const seen = new Set();
  const results = [];
  for (const result of payload.results) {
    const lat = coordinateNumber(result?.LATITUDE);
    const lng = coordinateNumber(result?.LONGITUDE);
    if (!isSingaporePoint({ lat, lng })) continue;
    const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const street = [result.BLK_NO, result.ROAD_NAME].map(addressPart).filter(Boolean).join(" ");
    const parts = [addressPart(result.BUILDING), street].filter(Boolean);
    const postal = typeof result.POSTAL === "string" ? result.POSTAL : undefined;
    const locality = /^\d{6}$/.test(postal) ? `Singapore ${postal}` : "Singapore";
    const label = parts.length ? [...parts, locality].join(", ") : addressPart(result.ADDRESS) || locality;
    results.push({ lat, lng, label, postal });
    if (results.length >= limit) break;
  }
  return results;
}

function coordinateNumber(value) {
  return typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
}

function addressPart(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text === "NIL" ? "" : text;
}
