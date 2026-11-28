import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { findCompany, normalizeResearch } from "../src/research.mjs";

const company = findCompany("AAPL");
const filing = { start: "2024-09-29", end: "2025-09-27", val: 400, form: "10-K", filed: "2025-10-31", accn: "0000320193-25-000001" };
const snapshot = normalizeResearch(company, {
  facts: { "us-gaap": { Revenues: { units: { USD: [
    { ...filing, form: "10-Q" }, { ...filing, start: "2025-07-01" }, filing,
    { ...filing, val: 420, filed: "2026-10-31", accn: "0000320193-26-000001" },
  ] } } } },
}, { filings: { recent: { form: ["8-K", "4"], accessionNumber: [filing.accn, filing.accn], filingDate: [filing.filed, filing.filed] } } }, "2026-11-27T19:00:00Z");

function harness({ benchmarkEnabled = false, retrieve, reserveAnswer = () => true } = {}) {
  const saved = new Map();
  const cache = new Map();
  return createHandler({
    benchmarkEnabled, log: () => {},
    retrieve: retrieve ?? (async () => snapshot),
    generate: async (_question, evidence) => {
      assert.equal(evidence.annual[0].valueUsd, 420);
      return { text: "Reported result [1].", model: "Test model" };
    },
    store: {
      getResearch: (key) => cache.get(key),
      putResearch: (key, value) => cache.set(key, value),
      getWatchlist: (owner) => [...(saved.get(owner) ?? [])],
      setWatchlist: (owner, symbol, value) => {
        if (!saved.has(owner)) saved.set(owner, new Set());
        return value ? saved.get(owner).add(symbol) : saved.get(owner).delete(symbol);
      },
      reserveAnswer,
    },
  });
}

function event(path, { method = "GET", sub = "first", tokenType = "access", query, body } = {}) {
  return {
    rawPath: `/api/${path}`, queryStringParameters: query, body: body && JSON.stringify(body),
    requestContext: { http: { method }, authorizer: { jwt: { claims: { sub, token_use: tokenType } } } },
  };
}

test("normalized fiscal-year and source data excludes quarterly flows and keeps latest filings", () => {
  assert.equal(snapshot.series.length, 1);
  assert.equal(snapshot.series[0].amount, 420);
  assert.match(snapshot.series[0].url, /0000320193-26-000001-index\.htm$/);
  assert.deepEqual(snapshot.filings.map((record) => record.form), ["8-K"]);
});

test("the backend requires an access token and isolates idempotent watchlists by user", async () => {
  const handler = harness();
  assert.equal((await handler(event("watchlist", { tokenType: "id" }))).statusCode, 401);
  await handler(event("watchlist/AAPL", { method: "PUT" }));
  await handler(event("watchlist/AAPL", { method: "PUT" }));
  assert.equal(JSON.parse((await handler(event("watchlist"))).body).companies.length, 1);
  assert.deepEqual(JSON.parse((await handler(event("watchlist", { sub: "second" }))).body).companies, []);
  assert.equal((await handler(event("watchlist/AAPL", { method: "DELETE" }))).statusCode, 200);
  assert.deepEqual(JSON.parse((await handler(event("watchlist"))).body).companies, []);
});

test("cache and authorized benchmark return the same research, with independent upstream calls", async () => {
  let lookups = 0;
  const handler = harness({ benchmarkEnabled: true, retrieve: () => { lookups++; return snapshot; } });
  const miss = await handler(event("research/AAPL"));
  const hit = await handler(event("research/AAPL"));
  const bypass = await handler(event("research/AAPL", { query: { cache: "bypass" } }));
  assert.deepEqual([miss, hit, bypass].map((result) => result.headers["x-luna-cache"]), ["MISS", "HIT", "BYPASS"]);
  assert.equal(lookups, 2);
  assert.equal(bypass.body, hit.body);
  assert.equal((await harness()(event("research/AAPL", { query: { cache: "bypass" } }))).statusCode, 403);
});

test("answer responses carry retrieved citations and a denied quota prevents generation", async () => {
  const ask = event("ask", { method: "POST", body: { symbol: "AAPL", question: "What was annual revenue?" } });
  const result = JSON.parse((await harness()(ask)).body);
  assert.match(result.answer, /\[1\]/);
  assert.match(result.sources[0].url, /^https:\/\/www\.sec\.gov\//);
  assert.equal((await harness({ reserveAnswer: () => false })(ask)).statusCode, 429);
});
