import { findCompany, researchEvidence, searchCompanies } from "./research.mjs";

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readBody(event) {
  if (event.isBase64Encoded || typeof event.body !== "string" || event.body.length > 4096) {
    throw new HttpError(400, "Submit a JSON request of up to 4 KB.");
  }
  try {
    return JSON.parse(event.body) ?? {};
  } catch {
    throw new HttpError(400, "The request body must contain valid JSON.");
  }
}

function respond(statusCode, value, headers = {}) {
  return {
    statusCode,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
    body: JSON.stringify(value),
  };
}

function researchPath(event) {
  return event.rawPath?.replace(/^\/api\/class-research\//, "/api/");
}

export function createHandler({ store, retrieve, generate, benchmarkEnabled = false, log = console.log }) {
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

  async function handle(event, record) {
    const claims = event.requestContext?.authorizer?.jwt?.claims;
    if (claims?.token_use !== "access" || !claims.sub) throw new HttpError(401, "Sign in to continue.");
    const owner = claims.sub;
    const method = event.requestContext?.http?.method;
    const path = researchPath(event);

    if (method === "GET" && path === "/api/search") {
      const term = String(event.queryStringParameters?.q ?? "").slice(0, 80);
      return respond(200, { companies: searchCompanies(term) });
    }
    if (method === "GET" && path === "/api/watchlist") {
      const saved = await store.getWatchlist(owner);
      return respond(200, { companies: saved.map(findCompany).filter(Boolean) });
    }
    const [, area, symbol] = /^\/api\/(research|watchlist)\/([A-Z]{1,10})$/.exec(path) ?? [];
    if (area) {
      const company = findCompany(symbol);
      if (!company) throw new HttpError(404, "This company is outside the demo catalog.");
      if (method === "GET" && area === "research") {
        record.route = "research";
        record.symbol = symbol;
        const wantsBypass = event.queryStringParameters?.cache === "bypass";
        if (wantsBypass && !benchmarkEnabled) throw new HttpError(403, "Benchmarking is disabled.");
        const result = await research(company, wantsBypass);
        record.cache = result.cache;
        return respond(200, result.research, { "x-luna-cache": result.cache });
      }
      if (area === "watchlist" && (method === "PUT" || method === "DELETE")) {
        record.route = "watchlist";
        await store.setWatchlist(owner, symbol, method === "PUT");
        return respond(200, { saved: method === "PUT", symbol });
      }
    }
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
      if (!await store.reserveAnswer(owner)) throw new HttpError(429, "The daily AI limit has been reached. Try again tomorrow UTC.");
      const answer = await generate(question, evidence.data);
      record.inputTokens = answer.inputTokens;
      record.outputTokens = answer.outputTokens;
      return respond(200, { answer: answer.text, model: answer.model, sources: evidence.sources });
    }
    throw new HttpError(404, "This route does not exist.");
  }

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
      if (!error.status) log(JSON.stringify({ event: "service_error", route: record.route, kind: error.name }));
      response = respond(error.status ?? 503, { error: error.status ? error.message : "The service is temporarily unavailable. Please try again." });
    } finally {
      log(JSON.stringify({ ...record, status: response?.statusCode ?? 500, elapsedMs: Math.round(performance.now() - started) }));
    }
    return { ...response, headers: { ...response.headers, "x-luna-request-id": record.requestId ?? "local" } };
  };
}
