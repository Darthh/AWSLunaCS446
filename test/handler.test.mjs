import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
import { findCompany, normalizeResearch } from "../src/research.mjs";

// Sample SEC data for AAPL. It includes a quarterly row and an older duplicate that should both be filtered out
const company = findCompany("AAPL");
const filing = { start: "2024-09-29", end: "2025-09-27", val: 400, form: "10-K", filed: "2025-10-31", accn: "0000320193-25-000001" };
const snapshot = normalizeResearch(company, {
  facts: { "us-gaap": { Revenues: { units: { USD: [
    { ...filing, form: "10-Q" }, { ...filing, start: "2025-07-01" }, filing,
    { ...filing, val: 420, filed: "2026-10-31", accn: "0000320193-26-000001" },
  ] } } } },
}, { filings: { recent: { form: ["8-K", "4"], accessionNumber: [filing.accn, filing.accn], filingDate: [filing.filed, filing.filed] } } }, "2026-11-27T19:00:00Z");

// Builds a handler with fake storage and a fake AI so the tests never touch AWS
function harness({ benchmarkEnabled = false, retrieve, reserveAnswer = () => true } = {}) {
  const saved = new Map();
  const cache = new Map();
  const lists = new Map();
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
      getWatchlists: (owner) => structuredClone(lists.get(owner) ?? null),
      putWatchlists: (owner, value) => lists.set(owner, structuredClone(value)),
      reserveAnswer,
    },
  });
}

// Builds a fake API Gateway request from a signed in user
function event(path, { method = "GET", sub = "first", tokenType = "access", query, body } = {}) {
  return {
    rawPath: `/api/${path}`, queryStringParameters: query, body: body && JSON.stringify(body),
    requestContext: { http: { method }, authorizer: { jwt: { claims: { sub, token_use: tokenType } } } },
  };
}

// Only full year annual report rows count, and the newest filing wins
test("normalized fiscal-year and source data excludes quarterly flows and keeps latest filings", () => {
  assert.equal(snapshot.series.length, 1);
  assert.equal(snapshot.series[0].amount, 420);
  assert.match(snapshot.series[0].url, /0000320193-26-000001-index\.htm$/);
  assert.deepEqual(snapshot.filings.map((record) => record.form), ["8-K"]);
});

// A request needs an access token, saving twice keeps one entry, and users never see each other's lists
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

// The site's watchlist saves tickers outside the demo catalog, but research on them stays a 404
test("any ticker can be watchlisted while research stays inside the demo catalog", async () => {
  const handler = harness();
  assert.equal((await handler(event("watchlist/BRK-B", { method: "PUT" }))).statusCode, 200);
  assert.deepEqual(JSON.parse((await handler(event("watchlist"))).body).companies, [{ symbol: "BRK-B" }]);
  assert.equal((await handler(event("research/BRK-B"))).statusCode, 404);
  assert.equal((await handler(event("watchlist/bad^sym", { method: "PUT" }))).statusCode, 404);
});

// The watchlist page saves named lists with order and shares, and its first list stays the research page's watchlist
test("watchlist lists keep order and shares, and the first list follows the saved tickers", async () => {
  const handler = harness();
  const read = async (sub) => JSON.parse((await handler(event("watchlists", { sub }))).body).lists;
  await handler(event("watchlist/AAPL", { method: "PUT" }));
  assert.deepEqual(await read(), [{ id: 0, name: "My watchlist", items: [{ symbol: "AAPL", name: "Apple", shares: null }] }]);
  const lists = [
    { id: 0, name: "Core", items: [{ symbol: "NVDA", name: null, shares: 2.5 }, { symbol: "AAPL", name: null, shares: null }] },
    { id: 3, name: "Tech", items: [{ symbol: "BRK-B", name: null, shares: 1 }] },
  ];
  assert.equal((await handler(event("watchlists", { method: "PUT", body: { lists } }))).statusCode, 200);
  assert.deepEqual(await read(), lists);
  // The first list is the research page's watchlist, both ways
  assert.deepEqual(JSON.parse((await handler(event("watchlist"))).body).companies.map(({ symbol }) => symbol).sort(), ["AAPL", "NVDA"]);
  await handler(event("watchlist/NVDA", { method: "DELETE" }));
  await handler(event("watchlist/MSFT", { method: "PUT" }));
  assert.deepEqual((await read())[0].items.map(({ symbol }) => symbol), ["AAPL", "MSFT"]);
  assert.deepEqual(await read("second"), [{ id: 0, name: "My watchlist", items: [] }]);
  // Bad shapes are refused and change nothing
  for (const bad of [[], [{ ...lists[1] }], [{ ...lists[0], items: [{ symbol: "x y" }] }], [{ ...lists[0], items: [{ symbol: "A", shares: -1 }] }]]) {
    assert.equal((await handler(event("watchlists", { method: "PUT", body: { lists: bad } }))).statusCode, 400);
  }
  assert.equal((await read())[1].name, "Tech");
});

// The cache and the bypass return the same data, and bypass is blocked unless benchmark mode is on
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

// Answers come with SEC source links, and no answer is made once the daily limit is used up
test("answer responses carry retrieved citations and a denied quota prevents generation", async () => {
  const ask = event("ask", { method: "POST", body: { symbol: "AAPL", question: "What was annual revenue?" } });
  const result = JSON.parse((await harness()(ask)).body);
  assert.match(result.answer, /\[1\]/);
  assert.match(result.sources[0].url, /^https:\/\/www\.sec\.gov\//);
  assert.equal((await harness({ reserveAnswer: () => false })(ask)).statusCode, 429);
});
