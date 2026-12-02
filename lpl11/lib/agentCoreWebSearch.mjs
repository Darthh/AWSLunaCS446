import { BedrockAgentCoreClient, InvokeWebSearchCommand } from "@aws-sdk/client-bedrock-agentcore";
import { awsClientOptions } from "./awsAuth.mjs";

// Each call consumes one slot from the shared daily budget. Avoid SDK retries.
const client = new BedrockAgentCoreClient({ ...awsClientOptions(), maxAttempts: 1 });

// Some result titles arrive HTML-escaped ("Nvidia&#39;s drop").
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi, (match, entity) => {
  if (entity[0] !== "#") return ENTITIES[entity.toLowerCase()];
  const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : match;
});

// Quote and listing pages, not stories: "NVIDIA (NVDA) Stock Price, News & Analysis", "NASDAQ: NVDA Live".
const NOT_A_STORY = /stock price|\bquote\b|news (&|and) (analysis|headlines)|latest stock news|\blive\b|historical prices|latest info/i;

// Web results as stock-news cards. sec.gov pages are filings, not news.
export function stockNewsSources(results) {
  return results.flatMap((result) => {
    const domain = new URL(result.url).hostname.replace(/^www\./, "");
    if (/(^|\.)sec\.gov$/.test(domain) || NOT_A_STORY.test(result.title)) return [];
    return [{
      title: result.title.slice(0, 180),
      url: result.url,
      domain,
      publisher: domain,
      publishedDate: result.publishedDate?.slice(0, 10) ?? null,
      excerpt: result.excerpt.slice(0, 520),
      image: null,
    }];
  });
}

export async function searchAgentCore(query) {
  const searchQuery = Array.from(query.trim().replace(/\s+/g, " ")).slice(0, 200).join("").trimEnd();
  const { results } = await client.send(new InvokeWebSearchCommand({
    webSearchId: "web-search.v1",
    searchQuery,
    maxResults: 6,
  }), { abortSignal: AbortSignal.timeout(12_000) });

  const seen = new Set();
  return (results ?? []).flatMap((result) => {
    const url = URL.parse(result.url ?? "");
    const excerpt = result.text && decode(result.text).replace(/\s+/g, " ").trim().slice(0, 800);
    if (!url || !["http:", "https:"].includes(url.protocol) || !excerpt || seen.has(url.href)) return [];
    seen.add(url.href);
    return [{
      title: (result.title && decode(result.title).trim()) || url.hostname,
      url: url.href,
      excerpt,
      publishedDate: result.publishedAt?.toISOString() ?? null,
    }];
  });
}
