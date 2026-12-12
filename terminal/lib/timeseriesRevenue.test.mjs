import assert from "node:assert/strict";
import { test } from "node:test";
import { timeseriesResults, withRevenue } from "./timeseriesRevenue.mjs";

const series = (type, values) => ({ meta: { type: [type] }, [type]: values.map((raw, i) => ({ asOfDate: `202${i}-09-30`, reportedValue: { raw } })) });

test("every revenue request also asks for OperatingRevenue, which Yahoo still sends", () => {
  assert.deepEqual(withRevenue(["annualTotalRevenue", "annualNetIncome"]), ["annualTotalRevenue", "annualOperatingRevenue", "annualNetIncome"]);
});

test("OperatingRevenue stands in for a missing TotalRevenue, and loses to one Yahoo sends", () => {
  const read = (results) => {
    const total = timeseriesResults(results).find((r) => r.meta?.type?.[0] === "annualTotalRevenue" && r.annualTotalRevenue?.length);
    return total?.annualTotalRevenue?.map((v) => v.reportedValue.raw);
  };
  // December 2026: TotalRevenue arrives empty for every symbol.
  assert.deepEqual(read([series("annualTotalRevenue", []), series("annualOperatingRevenue", [416, 478]), series("annualNetIncome", [112, 132])]), [416, 478]);
  assert.deepEqual(read([series("annualOperatingRevenue", [416])]), [416]);
  assert.deepEqual(read([series("annualOperatingRevenue", [1]), series("annualTotalRevenue", [9])]), [9]);
  assert.equal(read([series("annualNetIncome", [1])]), undefined);
});
