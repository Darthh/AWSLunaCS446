// Ported from feargreedflow.com (sentiment-lab app/api/stock-profile/parse.ts).
// Yahoo stopped sending TotalRevenue in December 2026, for every symbol and
// basis; OperatingRevenue carries the same total. Each fundamentals request
// asks for both, and an OperatingRevenue series stands in for a missing
// TotalRevenue (Revenue vs. Earnings, the Financials tab, P/S history).
export const withRevenue = (types) =>
  types.flatMap((t) => (t.endsWith("TotalRevenue") ? [t, t.replace(/TotalRevenue$/, "OperatingRevenue")] : [t]));

// Renames each OperatingRevenue result to TotalRevenue when Yahoo sent no TotalRevenue of its own.
export function timeseriesResults(results = []) {
  const typeOf = (r) => r?.meta?.type?.[0];
  const filled = new Set(results.filter((r) => r?.[typeOf(r) ?? ""]?.length).map(typeOf));
  return results.map((r) => {
    const type = typeOf(r), total = type?.replace(/OperatingRevenue$/, "TotalRevenue");
    return type && total && type !== total && !filled.has(total) ? { meta: { type: [total] }, [total]: r[type] } : r;
  });
}
