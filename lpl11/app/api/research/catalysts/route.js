import { auth } from "@/auth";
import { checkRateLimit } from "@/lib/rateLimit";
import {
  NewsNotConfiguredError,
  mergeResearchResults,
  researchPayload,
  searchCompanyNews,
} from "@/lib/newsResearch";
import { rankNews } from "@/lib/research";
import { searchAgentCore, stockNewsSources, withPreviewImages } from "@/lib/agentCoreWebSearch.mjs";
import { reserveClassNewsSearch } from "@/lib/classChatBudget.mjs";

const ANON_RESEARCH_LIMIT = 12;
const USER_RESEARCH_LIMIT = 80;

// shortcut: per-instance cache, so each warm Lambda pays one search per stock and move; share it (DynamoDB) if the daily news budget runs out.
const agentCoreCache = new Map();
const CACHE_MS = 6 * 60 * 60 * 1000;

// Without Finnhub, AgentCore Web Search finds reporting dated near the move.
// Only the validated symbol and date reach the search and cache key: the
// browser's `name` could otherwise bust the cache or put its own words in front of everyone.
async function agentCoreNews({ symbol, date }) {
  const key = `${symbol}:${date}`;
  const hit = agentCoreCache.get(key);
  if (hit?.until > Date.now()) return hit.sources;
  if (!await reserveClassNewsSearch()) {
    throw Object.assign(new Error("The daily news search limit has been reached. Try again tomorrow UTC."), { status: 429 });
  }
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const results = await searchAgentCore(`${symbol} stock news ${day}`);
  const ranked = rankNews(stockNewsSources(results), {
    targetDate: date,
    optionalTerms: [symbol, "earnings", "guidance", "analyst", "product", "regulation"],
  });
  // Yahoo Finance often republishes other outlets, so the original publishers go first; for some tickers it is all the search finds.
  const yahoo = (source) => /(^|\.)yahoo\.com$/.test(source.domain);
  const sources = await withPreviewImages([...ranked.filter((source) => !yahoo(source)), ...ranked.filter(yahoo)].slice(0, 3));
  agentCoreCache.set(key, { sources, until: Date.now() + CACHE_MS });
  return sources;
}

function validDay(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

function shiftDay(value, amount) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString();
}

// Finnhub hands back every article as an opaque finnhub.io/api/news?id=
// redirect. Following it gives the publisher's own URL, which is what the card
// should link to and label. It has to be a GET: Finnhub answers HEAD with a
// 302 back to its own homepage, so only a GET reaches the article. The
// response body is never read, and a publisher that blocks bots still answers
// with a redirect chain first - the final URL is all this needs, so a 403 is
// as good as a 200. Anything that fails keeps the wrapper, which still works.
async function resolveArticleUrl(source) {
  if (!/(^|\.)finnhub\.io$/.test(source.domain)) return source;
  try {
    const response = await fetch(source.url, {
      redirect: "follow",
      // The three resolve in parallel, so this is the wait for the slowest of
      // them rather than a per-article cost.
      signal: AbortSignal.timeout(9000),
      next: { revalidate: 86400 },
    });
    const finalUrl = response.url;
    if (!finalUrl || /(^|\.)finnhub\.io$/.test(new URL(finalUrl).hostname)) return source;
    const domain = new URL(finalUrl).hostname.replace(/^www\./, "");
    return { ...source, url: finalUrl, domain, publisher: source.publisher || domain };
  } catch {
    return source;
  }
}

export async function GET(request) {
  const symbol = request.nextUrl.searchParams.get("symbol")?.trim().toUpperCase();
  const name = request.nextUrl.searchParams.get("name")?.trim().slice(0, 100) || symbol;
  const date = request.nextUrl.searchParams.get("date")?.trim();
  const move = Number(request.nextUrl.searchParams.get("move"));
  if (!symbol?.match(/^[A-Z0-9.^=-]{1,16}$/) || !validDay(date) || !Number.isFinite(move) || Math.abs(move) > 500) {
    return Response.json({ error: "Bad symbol, date, or move" }, { status: 400 });
  }
  // The class build signs in with Cognito and has no Auth.js secret.
  const session = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET ? await auth() : null;
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const identity = session?.user?.id ?? `ip:${ip}`;
  const rate = await checkRateLimit(`news:catalyst:${identity}`, session?.user?.id ? USER_RESEARCH_LIMIT : ANON_RESEARCH_LIMIT);
  if (!rate.ok) {
    return Response.json(
      { error: "Research limit reached. Try again after the hourly window resets." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const direction = move >= 0 ? "rose" : "fell";
  const dates = { from: shiftDay(date, -3).slice(0, 10), to: shiftDay(date, 4).slice(0, 10) };
  const details = {
    configured: true,
    symbol,
    move: { date, pct: move, direction },
    caveat: "These sources were published near the move. Their timing supports context, not proof of causation.",
  };

  if (!process.env.FINNHUB_API_KEY) {
    try {
      const sources = await agentCoreNews({ symbol, date });
      return Response.json(researchPayload(sources, details), { headers: { "Cache-Control": "private, max-age=300" } });
    } catch (error) {
      if (error.status === 429) return Response.json({ error: error.message }, { status: 429 });
      console.error("AgentCore stock news failed", error?.name, error?.$metadata?.requestId);
      return Response.json({ error: "Recent news is temporarily unavailable." }, { status: 502 });
    }
  }

  try {
    const news = await searchCompanyNews({ symbol, ...dates });
    const sources = rankNews(mergeResearchResults(news), {
      targetDate: date,
      optionalTerms: [name, symbol, "earnings", "guidance", "analyst", "product", "regulation"],
    })
      .filter((source) => source.domain !== "sec.gov" && !source.domain.endsWith(".sec.gov"))
      // Yahoo Finance republishes other outlets' reporting behind its own
      // wall, so it is dropped in favour of whoever actually reported it.
      // Finnhub names the publisher in `source` (carried here as publisher
      // and author); the URL can't be used for this, because every Finnhub
      // article is an opaque finnhub.io/api/news?id= redirect.
      .filter((source) => {
        const publisher = `${source.publisher ?? ""} ${source.author ?? ""}`.toLowerCase();
        return !publisher.includes("yahoo") && !/(^|\.)yahoo\.com$/.test(source.domain);
      })
      .slice(0, 3);

    // ...and those redirects are followed here, so a card links to the article
    // itself rather than bouncing the reader through Finnhub. Only the three
    // that survived the cut are resolved, and a failure keeps the wrapper -
    // a working redirect beats a dead card.
    const resolved = (await Promise.all(sources.map(resolveArticleUrl))).filter(
      // A redirect can still land on Yahoo where the publisher name didn't say
      // so, so the rule is applied again to where the link actually goes.
      (source) => !/(^|\.)yahoo\.com$/.test(source.domain)
    );
    return Response.json(
      researchPayload(resolved, details),
      { headers: { "Cache-Control": "private, max-age=300" } }
    );
  } catch (error) {
    if (error instanceof NewsNotConfiguredError) {
      return Response.json({ configured: false, error: "Add FINNHUB_API_KEY to enable recent stock news." });
    }
    return Response.json({ error: error.message || "Catalyst research unavailable" }, { status: 502 });
  }
}
