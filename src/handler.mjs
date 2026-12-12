import { findCompany, researchEvidence, searchCompanies } from "./research.mjs";

// A small error type that carries the HTTP status we want to send back
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Reads the JSON body and turns bad or huge input into a clear 400 error
function readBody(event, limit = 4096) {
  if (event.isBase64Encoded || typeof event.body !== "string" || event.body.length > limit) {
    throw new HttpError(400, `Submit a JSON request of up to ${limit / 1024} KB.`);
  }
  try {
    return JSON.parse(event.body) ?? {};
  } catch {
    throw new HttpError(400, "The request body must contain valid JSON.");
  }
}

// Builds a JSON response. We never want the browser or CloudFront caching these
function respond(statusCode, value, headers = {}) {
  return {
    statusCode,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
    body: JSON.stringify(value),
  };
}

// The site's watchlist page: up to 10 named lists of up to 60 tickers, each with an optional share count.
// The limits and the ticker pattern match terminal/lib/watchlist.js
const SYMBOL = /^\^?[A-Z0-9][A-Z0-9.\-=^]{0,14}$/;
function cleanLists(raw) {
  const bad = () => new HttpError(400, "That watchlist could not be saved.");
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 10) throw bad();
  const ids = new Set();
  const lists = raw.map((list) => {
    const name = typeof list?.name === "string" ? list.name.trim().replace(/\s+/g, " ").slice(0, 40) : "";
    const { id, items } = list ?? {};
    if (!Number.isInteger(id) || id < 0 || id > 9 || ids.has(id) || !name || !Array.isArray(items) || items.length > 60) throw bad();
    ids.add(id);
    const symbols = new Set();
    return {
      id, name,
      items: items.map((item) => {
        const shares = item?.shares ?? null;
        if (!SYMBOL.test(item?.symbol) || symbols.has(item.symbol)) throw bad();
        if (shares !== null && !(typeof shares === "number" && shares > 0 && shares <= 1e12)) throw bad();
        symbols.add(item.symbol);
        return { symbol: item.symbol, name: typeof item.name === "string" ? item.name.slice(0, 120) : null, shares };
      }),
    };
  });
  // List 0 is "My watchlist". It always exists and comes first
  if (lists[0].id !== 0) throw bad();
  return lists;
}

// The research page saves tickers one at a time (the WATCH# rows), and those rows are the first list.
// So the first list keeps its saved order and shares for tickers still saved, and gains any added since
function withSavedTickers(lists, tickers) {
  const [first, ...rest] = lists ?? [{ id: 0, name: "My watchlist", items: [] }];
  const kept = first.items.filter(({ symbol }) => tickers.includes(symbol));
  const added = tickers
    .filter((symbol) => !kept.some((item) => item.symbol === symbol))
    .map((symbol) => ({ symbol, name: findCompany(symbol)?.name ?? null, shares: null }));
  return [{ ...first, items: [...kept, ...added] }, ...rest];
}

// CloudFront sends a longer path, so we trim it back to the plain /api routes below
function researchPath(event) {
  return event.rawPath?.replace(/^\/api\/class-research\//, "/api/");
}

// Builds the Lambda handler. The store, SEC fetcher and AI model are passed in so tests can swap them out
export function createHandler({ store, retrieve, generate, benchmarkEnabled = false, log = console.log }) {
  // Look in the DynamoDB cache first and only go to the SEC when we miss
  // Bypass skips the cache on purpose. The benchmark uses it to time the slow path
  async function research(company, bypass = false) {
    if (!bypass) {
      const cached = await store.getResearch(company.symbol);
      if (cached) return { research: cached, cache: "HIT" };
    }
    let value;
    try {
      value = await retrieve(company);
    } catch (error) {
      log(JSON.stringify({ event: "research_unavailable", symbol: company.symbol, reason: error.message }));
      throw new HttpError(503, "SEC EDGAR is temporarily unavailable. Please try again shortly.");
    }
    if (!bypass) await store.putResearch(company.symbol, value);
    return { research: value, cache: bypass ? "BYPASS" : "MISS" };
  }

  // Checks who is calling, then sends the request to the matching route below
  async function handle(event, record) {
    // API Gateway already checked the Cognito token. We only accept access tokens, not ID tokens
    const claims = event.requestContext?.authorizer?.jwt?.claims;
    if (claims?.token_use !== "access" || !claims.sub) throw new HttpError(401, "Sign in to continue.");
    // The user id comes from the token, so nobody can read or change someone else's watchlist
    const owner = claims.sub;
    const method = event.requestContext?.http?.method;
    const path = researchPath(event);

    // Search the small demo catalog by ticker or name
    if (method === "GET" && path === "/api/search") {
      const term = String(event.queryStringParameters?.q ?? "").slice(0, 80);
      return respond(200, { companies: searchCompanies(term) });
    }
    // Load the tickers this user saved. Tickers outside the demo catalog come back without a name
    if (method === "GET" && path === "/api/watchlist") {
      const saved = await store.getWatchlist(owner);
      return respond(200, { companies: saved.map((symbol) => findCompany(symbol) ?? { symbol }) });
    }
    // Every list on the watchlist page, in order, with shares. PUT replaces them all
    if (path === "/api/watchlists" && (method === "GET" || method === "PUT")) {
      record.route = "watchlists";
      const tickers = await store.getWatchlist(owner);
      if (method === "GET") return respond(200, { lists: withSavedTickers(await store.getWatchlists(owner), tickers) });
      const lists = cleanLists(readBody(event, 131072).lists);
      await store.putWatchlists(owner, lists);
      // Keep the research page's rows in step with the first list
      const first = lists[0].items.map(({ symbol }) => symbol);
      await Promise.all([
        ...first.filter((symbol) => !tickers.includes(symbol)).map((symbol) => store.setWatchlist(owner, symbol, true)),
        ...tickers.filter((symbol) => !first.includes(symbol)).map((symbol) => store.setWatchlist(owner, symbol, false)),
      ]);
      return respond(200, { lists });
    }
    // Paths that end in a ticker, like /api/research/AAPL or /api/watchlist/BRK-B
    const [, area, symbol] = /^\/api\/(research|watchlist)\/([A-Z0-9][A-Z0-9.=-]{0,14})$/.exec(path) ?? [];
    // PUT saves a ticker and DELETE removes it. Saving twice still leaves just one entry.
    // The site's "Add to watchlist" works on every stock page, so any ticker can be saved
    if (area === "watchlist" && (method === "PUT" || method === "DELETE")) {
      record.route = "watchlist";
      await store.setWatchlist(owner, symbol, method === "PUT");
      return respond(200, { saved: method === "PUT", symbol });
    }
    // Research stays limited to the demo catalog
    if (area === "research" && method === "GET") {
      const company = findCompany(symbol);
      if (!company) throw new HttpError(404, "This company is outside the demo catalog.");
      record.route = "research";
      record.symbol = symbol;
      // Skipping the cache is only allowed when benchmark mode is on for the stack
      const wantsBypass = event.queryStringParameters?.cache === "bypass";
      if (wantsBypass && !benchmarkEnabled) throw new HttpError(403, "Benchmarking is disabled.");
      const result = await research(company, wantsBypass);
      record.cache = result.cache;
      return respond(200, result.research, { "x-luna-cache": result.cache });
    }
    // Ask Luna. Check the question, gather the SEC facts, use up one AI credit, then ask the model
    if (method === "POST" && path === "/api/ask") {
      const input = readBody(event);
      const company = findCompany(input.symbol);
      const question = typeof input.question === "string" ? input.question.trim() : "";
      if (!company || !question || question.length > 400) {
        throw new HttpError(400, "Select a company and enter a question of up to 400 characters.");
      }
      const result = await research(company);
      record.cache = result.cache;
      const evidence = researchEvidence(result.research);
      if (!evidence.sources.length) throw new HttpError(503, "No filing evidence is available for this company.");
      // Only spend the daily AI allowance once we know there is evidence to answer with
      if (!await store.reserveAnswer(owner)) throw new HttpError(429, "The daily AI limit has been reached. Try again tomorrow UTC.");
      const answer = await generate(question, evidence.data);
      record.inputTokens = answer.inputTokens;
      record.outputTokens = answer.outputTokens;
      return respond(200, { answer: answer.text, model: answer.model, sources: evidence.sources });
    }
    throw new HttpError(404, "This route does not exist.");
  }

  // The real entry point. Every request gets timed and logged to CloudWatch, even when it fails
  return async (event) => {
    const started = performance.now();
    const rawPath = researchPath(event);
    const record = {
      event: "request", requestId: event.requestContext?.requestId,
      route: ["/api/search", "/api/watchlist", "/api/ask"].includes(rawPath) ? rawPath.slice(5) : "other",
      method: event.requestContext?.http?.method,
    };
    let response;
    try {
      response = await handle(event, record);
    } catch (error) {
      // Errors we threw on purpose show their message. Anything else gets a plain 503 so no internals leak out
      if (!error.status) log(JSON.stringify({ event: "service_error", route: record.route, kind: error.name }));
      response = respond(error.status ?? 503, { error: error.status ? error.message : "The service is temporarily unavailable. Please try again." });
    } finally {
      log(JSON.stringify({ ...record, status: response?.statusCode ?? 500, elapsedMs: Math.round(performance.now() - started) }));
    }
    return { ...response, headers: { ...response.headers, "x-luna-request-id": record.requestId ?? "local" } };
  };
}
