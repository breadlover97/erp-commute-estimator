import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadAppForTest } from "./app-test-harness.mjs";
import { lookupErpRate } from "../public/lib/erp-engine.js";
import { singaporeDateTime } from "../public/planner-utils.js";

const data = JSON.parse(await readFile(new URL("../public/data/erp-data.json", import.meta.url), "utf8"));
const context = await loadAppForTest(data);
const { api } = context;
const vehicles = {
  motorcycle: { multiplier: 0.5, label: "Motorcycle" },
  car: { multiplier: 1, label: "Car" },
  heavy: { multiplier: 1.5, label: "Heavy vehicle" },
  "very-heavy": { multiplier: 2, label: "Very heavy vehicle" },
};

// Expected amounts independently read from both official rate tables and the January announcement.
const cases = [
  ["50", "2026-10-30", "08:45", "motorcycle", 3, "motorcycle multiplier"],
  ["50", "2026-10-30", "08:45", "car", 6, "current KPE rate"],
  ["50", "2026-10-30", "08:45", "heavy", 9, "heavy vehicle multiplier"],
  ["50", "2026-10-30", "08:45", "very-heavy", 12, "very heavy vehicle multiplier"],
  ["50", "2026-10-31", "08:45", "car", 0, "Saturday"],
  ["50", "2026-11-01", "08:45", "car", 0, "Sunday"],
  ["50", "2026-11-09", "08:45", "car", 0, "Deepavali observed holiday"],
  ["50", "2027-02-08", "08:45", "car", 0, "2027 Chinese New Year observed holiday"],
  ["46,67", "2026-12-24", "18:15", "car", 0, "Christmas Eve cutoff"],
  ["46,67", "2026-12-31", "18:15", "car", 0, "New Year's Eve cutoff"],
  ["12", "2026-10-30", "11:00", "car", 0.5, "Orchard opening transition"],
  ["12", "2026-10-30", "11:05", "car", 1, "Orchard full rate"],
  ["12", "2026-10-30", "18:55", "car", 0.5, "Orchard closing transition"],
  ["12", "2026-10-30", "19:00", "car", 0, "Orchard closed"],
  ["50", "2026-11-20", "08:45", "car", 6, "last weekday before school-holiday rates"],
  ["50", "2026-11-23", "08:30", "car", 4.5, "five-minute KPE transition on first day"],
  ["50", "2026-11-23", "08:35", "motorcycle", 2.5, "motorcycle uses holiday rate"],
  ["50", "2026-11-23", "08:55", "car", 3, "KPE end-of-period transition"],
  ["50", "2026-11-23", "09:30", "car", 0, "free KPE interval overrides standard charge"],
  ["50", "2026-12-31", "08:45", "car", 5, "final day of school-holiday rates"],
  ["50", "2027-01-01", "08:45", "car", 0, "New Year's Day"],
  ["50", "2027-01-04", "08:45", "car", 6, "standard rates resume"],
  ["36", "2026-11-23", "09:00", "car", 0, "AYE Alexandra holiday waiver"],
  ["52,53,74", "2026-11-23", "07:35", "car", 4, "citybound AYE holiday rate"],
  ["35", "2026-11-23", "07:00", "car", 0.5, "CTE before Braddell opening transition"],
  ["31,33,34", "2026-11-23", "08:35", "car", 4, "CTE after Braddell holiday rate"],
  ["42", "2026-11-23", "08:35", "car", 4, "PIE slip road into CTE holiday rate"],
  ["68", "2026-11-23", "08:00", "car", 2, "CTE auxiliary lane transition"],
  ["46,67", "2026-11-23", "19:25", "car", 1, "northbound CTE after PIE transition"],
  ["46,67", "2026-11-23", "19:30", "car", 0, "northbound CTE after PIE holiday waiver"],
  ["51", "2026-11-23", "18:00", "car", 0, "northbound CTE before PIE holiday waiver"],
  ["92,93", "2026-11-23", "18:35", "car", 0, "eastbound MCE holiday waiver"],
  ["37,38", "2026-11-23", "08:55", "car", 0.5, "PIE Adam Road holiday transition"],
  ["32,45", "2026-11-23", "07:30", "car", 0.5, "PIE Kallang Bahru holiday transition"],
  ["65", "2026-11-23", "07:35", "car", 0, "PIE Eunos Link holiday waiver"],
  ["65", "2026-11-23", "08:00", "car", 0.5, "PIE Eunos Link resumes at a transition rate"],
  ["32,45", "2026-12-31", "08:45", "car", 4, "January increase does not apply early"],
  ["32,45", "2027-01-04", "08:45", "car", 5, "announced PIE increase"],
  ["51", "2027-01-04", "17:05", "car", 1, "announced northbound CTE increase"],
];
for (const [group, day, time, vehicle, expected, label] of cases) {
  const [hours, minutes] = time.split(":").map(Number);
  assert.equal(lookupErpRate(data, group, day, hours * 60 + minutes, vehicles[vehicle]).amount, expected, label);
}

// Check each five-minute tariff band through the holiday rollover, including
// locations whose December override was a zero. The November announcement
// supplies only the two half-hour exceptions to the standard timetable.
const rolloverDays = ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"];
let rolloverChecks = 0;
for (const { id } of data.groups) {
  const standard = data.baseRates.filter((rate) => rate.groupId === id);
  const holiday = data.adjustments.filter((rate) => rate.groupId === id && rate.toDate === "2026-12-31");
  for (let minute = 0; minute < 1440; minute += 5) {
    const clock = [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");
    const inBand = (rate) => rate.start <= clock && clock < rate.end;
    const baseAmount = standard.find(inBand)?.amount ?? 0;
    const decemberAmount = minute < 780 ? holiday.find(inBand)?.amount ?? baseAmount : 0;
    let januaryAmount = baseAmount;
    if (id === "32,45" && minute >= 510 && minute < 540) januaryAmount = 5;
    if (id === "51" && minute >= 1020 && minute < 1050) januaryAmount = 1;
    const expected = [decemberAmount, 0, 0, 0, januaryAmount];
    for (const [index, date] of rolloverDays.entries()) {
      const rate = lookupErpRate(data, id, date, minute, vehicles.car);
      assert.equal(rate.amount, expected[index], `${id} ${date} ${clock} rollover amount`);
      assert.equal(rate.estimated, date === "2027-01-04", `${id} ${date} ${clock} coverage`);
      rolloverChecks++;
    }
  }
}

const trip = (matches, day, time, vehicle = "car") => api.calculateTrip(
  { durationSeconds: 1800 }, matches, singaporeDateTime(day, time), vehicle, "Outbound",
);
const outbound = trip([match("50", 0.4), match("35", 0.6)], "2026-10-30", "08:00");
assert.equal(outbound.total, 8);
assert.equal(JSON.stringify(outbound.entries.map((entry) => [entry.groupId, entry.amount, entry.crossingTime])),
  JSON.stringify([["50", 5, "08:12"], ["35", 3, "08:18"]]), "Crossing times select the applicable current rates");
assert.equal(trip([match("50", 0.4), match("35", 0.6)], "2026-11-23", "08:00").total, 7,
  "Route totals apply the school-holiday table at each crossing");
const returning = trip([match("46,67", 0.5)], "2026-10-30", "18:00");
assert.equal(returning.total, 4);
assert.equal(outbound.total + returning.total, 12, "Combined outbound and return totals");
assert.equal(trip([match("50", 0.5)], "2026-10-31", "08:30", "very-heavy").total, 0);
const sharedSet = [match("46,67", 0.2), match("46,67", 0.4, "67")];
assert.equal(trip(sharedSet, "2026-10-30", "18:00").total, 4, "An expressway gantry set is charged once");
const orchard = trip([match("4", 0.2), match("12", 0.7)], "2026-10-30", "12:00");
assert.equal(orchard.total, 2, "Separate Orchard entries remain separately chargeable despite sharing a tariff");
const beforeCutoff = trip([match("12", 0)], "2026-12-31", "12:59");
const afterCutoff = trip([match("12", 0.5)], "2026-12-31", "12:59");
assert.equal(beforeCutoff.total, 1);
assert.equal(afterCutoff.total, 0, "Holiday-eve cutoff applies at gantry crossing, not departure");
const renderCoverage = vm.runInContext("renderEstimateCoverage", context);
const coverage = context.document.querySelector("#estimate-coverage");
renderCoverage([{ trip: trip([match("50", 0.5)], "2027-01-03", "08:30") }]);
assert.equal(coverage.hidden, true, "The free New Year weekend is covered by confirmed operating rules.");
renderCoverage([{ trip: trip([match("50", 0.5)], "2027-01-04", "08:30") }]);
assert.match(coverage.textContent, /Projected rates/);
assert.equal(coverage.className, "estimate-coverage", "A projected weekday schedule has a visible coverage warning.");
const eveRows = vm.runInContext('buildErpRateRows("12", "2026-12-31", "car")', context);
assert.equal(eveRows.find((row) => row.start <= 779 && 779 < row.end).amount, 1);
assert.equal(eveRows.find((row) => row.start <= 780 && 780 < row.end).amount, 0,
  "The gantry rate table also splits at the New Year's Eve cutoff");
const holidayRows = vm.runInContext('buildErpRateRows("50", "2026-11-23", "car")', context);
assert.equal(holidayRows.find((row) => row.start === 510).amount, 4.5);
assert.equal(holidayRows.find((row) => row.start === 515).amount, 5,
  "The gantry rate table shows the new five-minute transition and peak");
for (const minutes of [0, 419, 1200, 1439]) {
  const detail = vm.runInContext(`erpDetailModel({ groupId: "50", dateString: "2026-11-23", vehicleType: "car", highlightMinutes: ${minutes} })`, context);
  assert.equal(detail.activeRow.amount, 0, "Gantry details show the actual off-hours rate.");
  assert.ok(detail.activeRow.start <= minutes && minutes < detail.activeRow.end, "The selected clock falls in the highlighted row.");
}
assert.equal(lookupErpRate(data, "32,45", "2027-01-04", 510, vehicles.car).estimated, true,
  "The January announcement has half-hour rates only");
const uncertainEve = lookupErpRate(data, "12", "2027-03-09", 840, vehicles.car);
assert.equal(uncertainEve.amount, 1);
assert.equal(uncertainEve.estimated, true, "Conflicting official eve guidance is qualified, not silently free");
console.log(`Current ERP calculations passed: ${cases.length} rate/vehicle/calendar cases, ${rolloverChecks} year-end tariff checks, plus crossing, return and gantry-group regressions`);

function match(groupId, progressRatio, gantryNo) {
  const gantry = data.gantries.find((item) => item.groupId === groupId && (!gantryNo || item.gantryNo === gantryNo));
  assert.ok(gantry, `Missing gantry for ${groupId}`);
  return { gantry, progressRatio, progressMeters: 10000 * progressRatio, distanceMeters: 0, matchType: "marker" };
}
