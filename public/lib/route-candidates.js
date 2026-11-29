import { isSingaporePoint } from "../planner-utils.js";

export function parseOneMapRoutes(payload, providerMeta) {
  const alternatives = Array.isArray(payload?.alternativeroute) ? payload.alternativeroute : [];
  const routes = [];
  for (const [index, candidate] of [payload, ...alternatives, payload?.phyroute].entries()) {
    if (!candidate) continue;
    const summary = candidate.route_summary ?? candidate.routeSummary ?? candidate.summary ?? candidate.route?.route_summary;
    const geometry = candidate.route_geometry ?? candidate.routeGeometry ?? candidate.geometry ?? candidate.route?.route_geometry;
    const route = makeCandidate(
      oneMapPoints(geometry),
      summary?.total_distance ?? summary?.totalDistance ?? candidate.total_distance ?? candidate.totalDistance ?? candidate.distance,
      summary?.total_time ?? summary?.totalTime ?? candidate.total_time ?? candidate.totalTime ?? candidate.duration ?? candidate.time,
      { ...providerMeta, providerRank: providerMeta.providerRank + index * 0.05, routeName: oneMapRouteName(candidate) },
    );
    if (route && !routes.some((other) => identicalRoute(other, route))) routes.push(route);
  }
  return requireRoutes(routes, "OneMap");
}

function oneMapRouteName(candidate) {
  for (const field of [candidate.route_name, candidate.viaRoute, candidate.subtitle]) {
    const parts = Array.isArray(field) ? field : [field];
    const name = parts.filter((part) => typeof part === "string").map((part) => part.trim()).filter(Boolean).join(" / ");
    if (name) return name;
  }
  return "";
}

function identicalRoute(a, b) {
  return a.totalMeters === b.totalMeters && a.durationSeconds === b.durationSeconds &&
    a.points.length === b.points.length && a.points.every((point, index) =>
      point.lat === b.points[index].lat && point.lng === b.points[index].lng);
}

function oneMapPoints(geometry) {
  if (typeof geometry === "string") {
    const text = geometry.trim();
    if (text.startsWith("{") || text.startsWith("[")) {
      try { return oneMapPoints(JSON.parse(text)); }
      catch { /* A valid encoded latitude can also start with a brace. */ }
    }
    return decodePolyline(text, 1e5);
  }
  const coordinates = Array.isArray(geometry) ? geometry : geometry?.coordinates;
  return Array.isArray(coordinates) ? coordinates.flatMap(oneMapCoordinate) : [];
}

function oneMapCoordinate(point) {
  if (Array.isArray(point)) {
    if (Array.isArray(point[0])) return point.flatMap(oneMapCoordinate);
    const first = numeric(point[0]), second = numeric(point[1]);
    // In Singapore longitudes exceed 90 degrees, so legacy lat/lng and
    // GeoJSON lng/lat pairs can be distinguished without guessing.
    return Math.abs(first) > 90 ? { lat: second, lng: first } : { lat: first, lng: second };
  }
  return { lat: numeric(point?.lat ?? point?.latitude), lng: numeric(point?.lng ?? point?.lon ?? point?.longitude) };
}

export function parseOsrmRoutes(payload, providerMeta) {
  const candidates = payload?.code === "Ok" && Array.isArray(payload.routes) ? payload.routes : [];
  const routes = [];
  for (const candidate of candidates) {
    const coordinates = candidate?.geometry?.coordinates;
    if (!Array.isArray(coordinates)) continue;
    const points = coordinates.map((point) => ({ lat: numeric(point?.[1]), lng: numeric(point?.[0]) }));
    const route = makeCandidate(points, candidate.distance, candidate.duration, providerMeta);
    if (route) routes.push(route);
  }
  return requireRoutes(routes, "OSRM");
}

export function parseValhallaRoutes(payload, providerMeta) {
  const alternatives = Array.isArray(payload?.alternates) ? payload.alternates : [];
  const routes = [];
  for (const trip of [payload?.trip, ...alternatives.map((item) => item?.trip ?? item)]) {
    if (!Array.isArray(trip?.legs) || !trip.legs.length) continue;
    const legs = trip.legs.map((leg) => decodePolyline(leg?.shape, 1e6));
    if (legs.some((points) => points.length < 2)) continue;
    const points = legs.flatMap((points, index) => index === 0 ? points : points.slice(1));
    const route = makeCandidate(points, numeric(trip.summary?.length) * 1000, trip.summary?.time, providerMeta);
    if (route) routes.push(route);
  }
  return requireRoutes(routes, "Valhalla");
}

function numeric(value) {
  return typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
}

function makeCandidate(points, distance, duration, metadata) {
  const totalMeters = numeric(distance), durationSeconds = numeric(duration);
  if (!Number.isFinite(totalMeters) || totalMeters < 0 || !Number.isFinite(durationSeconds) || durationSeconds < 0) return null;
  if (points.length < 2 || !isSingaporePoint(points[0]) || !isSingaporePoint(points.at(-1))) return null;
  if (points.some(({ lat, lng }) => !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)) return null;
  const route = buildRouteCandidate({ ...metadata, points, totalMeters, durationSeconds });
  // An all-identical shape cannot describe a nonzero journey. Retain real
  // zero-distance estimates where both selected addresses snap to the same road node.
  const stationary = route.cumulativeMeters.at(-1) === 0;
  if (stationary !== (totalMeters === 0) || (!stationary && durationSeconds === 0)) return null;
  return route;
}

function requireRoutes(routes, provider) {
  if (!routes.length) throw new Error(`No usable ${provider} driving route found.`);
  return routes;
}

function decodePolyline(shape, precision) {
  if (typeof shape !== "string") return [];
  let index = 0;
  const readDelta = () => {
    let value = 0;
    for (let shift = 0; index < shape.length && shift <= 30; shift += 5) {
      const byte = shape.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) break;
      value += (byte & 31) * 2 ** shift;
      if (byte < 32) return value % 2 ? -(value + 1) / 2 : value / 2;
    }
    return null;
  };
  let lat = 0, lng = 0;
  const points = [];
  while (index < shape.length) {
    const dLat = readDelta(), dLng = readDelta();
    if (dLat === null || dLng === null) return [];
    lat += dLat;
    lng += dLng;
    points.push({ lat: lat / precision, lng: lng / precision });
  }
  return points;
}

export function buildRouteCandidate(route) {
  const cumulativeMeters = buildCumulativeDistances(route.points);
  return {
    ...route,
    cumulativeMeters,
    shapeSignature: routeShapeSignature(route.points),
  };
}

export function rankRouteCandidates(routes, startPoint, endPoint) {
  const uniqueRoutes = dedupeRoutes(routes).filter((route) => route.points.length > 1);
  const fastestSeconds = Math.min(...uniqueRoutes.map((route) => route.durationSeconds));
  const shortestMeters = Math.min(...uniqueRoutes.map((route) => route.totalMeters));
  const directMeters = Math.max(haversineMeters(startPoint, endPoint), 1);

  return uniqueRoutes
    .map((route) => ({
      ...route,
      efficiencyScore: routeEfficiencyScore(route, fastestSeconds, shortestMeters, directMeters),
    }))
    .sort((a, b) => {
      if (Math.abs(a.efficiencyScore - b.efficiencyScore) > 1) {
        return a.efficiencyScore - b.efficiencyScore;
      }
      return a.providerRank - b.providerRank || a.durationSeconds - b.durationSeconds || a.totalMeters - b.totalMeters;
    });
}

export function routeEfficiencyScore(route, fastestSeconds, shortestMeters, directMeters) {
  const distancePenalty = Math.max(0, route.totalMeters - shortestMeters) * 0.012;
  const slowPenalty = Math.max(0, route.durationSeconds - fastestSeconds) * 0.35;
  const detourFactor = route.totalMeters / directMeters;
  const detourPenalty = Math.max(0, detourFactor - 1.65) * 260;
  const providerPenalty = route.providerRank * 18;
  return route.durationSeconds + distancePenalty + slowPenalty + detourPenalty + providerPenalty;
}

function dedupeRoutes(routes) {
  const uniqueRoutes = [];
  for (const route of routes) {
    const duplicate = uniqueRoutes.find((existing) => routesAreSimilar(existing, route));
    if (!duplicate) {
      uniqueRoutes.push(route);
      continue;
    }
    const duplicateScore =
      duplicate.durationSeconds + duplicate.totalMeters * 0.01 + duplicate.providerRank * 20;
    const routeScore = route.durationSeconds + route.totalMeters * 0.01 + route.providerRank * 20;
    if (routeScore < duplicateScore) {
      uniqueRoutes.splice(uniqueRoutes.indexOf(duplicate), 1, route);
    }
  }
  return uniqueRoutes;
}

function routesAreSimilar(a, b) {
  if (a.shapeSignature === b.shapeSignature) {
    return true;
  }
  const distanceClose = Math.abs(a.totalMeters - b.totalMeters) <= 220;
  const durationClose = Math.abs(a.durationSeconds - b.durationSeconds) <= 75;
  return distanceClose && durationClose && averageSampleDistance(a.points, b.points) <= 180;
}

function averageSampleDistance(aPoints, bPoints) {
  const samples = [0.2, 0.4, 0.6, 0.8];
  const total = samples.reduce((sum, ratio) => {
    const aPoint = aPoints[Math.min(aPoints.length - 1, Math.round((aPoints.length - 1) * ratio))];
    const bPoint = bPoints[Math.min(bPoints.length - 1, Math.round((bPoints.length - 1) * ratio))];
    return sum + haversineMeters(aPoint, bPoint);
  }, 0);
  return total / samples.length;
}

function routeShapeSignature(points) {
  const samples = [0, 0.25, 0.5, 0.75, 1];
  return samples
    .map((ratio) => {
      const point = points[Math.min(points.length - 1, Math.round((points.length - 1) * ratio))];
      return `${point.lat.toFixed(3)},${point.lng.toFixed(3)}`;
    })
    .join("|");
}

export function buildCumulativeDistances(points) {
  const cumulative = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulative[index] = cumulative[index - 1] + haversineMeters(points[index - 1], points[index]);
  }
  return cumulative;
}

export function haversineMeters(a, b) {
  const radius = 6371000;
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const deltaLat = toRadians(b.lat - a.lat);
  const deltaLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) * Math.sin(deltaLng / 2);
  return radius * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function toRadians(value) {
  return (value * Math.PI) / 180;
}
