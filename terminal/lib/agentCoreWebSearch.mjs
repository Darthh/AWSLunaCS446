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

// The article's own preview picture (og:image / twitter:image), https only.
const IMAGE_KEYS = ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"];
export function pageImage(html, pageUrl) {
  const found = {};
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attr = (name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"))?.slice(1).find((v) => v != null);
    const key = (attr("property") ?? attr("name"))?.toLowerCase();
    const content = attr("content")?.trim();
    if (key && content && !(key in found)) found[key] = content;
  }
  for (const key of IMAGE_KEYS) {
    const url = found[key] && URL.parse(decode(found[key]), pageUrl);
    if (url?.protocol === "https:") return url.href;
  }
  return null;
}

// https only, no IP or localhost hosts. The Lambda has no VPC, so its one internal
// service is the plain-http runtime API on 127.0.0.1, which an https request can't talk to.
const publicHttps = (url) => url?.protocol === "https:" && !/^[\d.]+$|^\[|localhost$/i.test(url.hostname);

// Reads only the page head, and gives up after 4 seconds; a blocked or slow site keeps image: null.
async function previewImage(source) {
  let url = URL.parse(source.url);
  const signal = AbortSignal.timeout(4000);
  try {
    let response;
    // Redirects are followed by hand so every hop passes the same check.
    for (let hop = 0; ; hop++) {
      if (hop > 3 || !publicHttps(url)) return source;
      response = await fetch(url, {
        signal,
        redirect: "manual",
        headers: { accept: "text/html", "user-agent": "Mozilla/5.0 (compatible; LunaTerminalClass/1.0)" },
      });
      if (response.status < 300 || response.status > 399) break;
      await response.body?.cancel();
      url = URL.parse(response.headers.get("location") ?? "", url);
    }
    if (!response.ok || !response.headers.get("content-type")?.includes("html")) return source;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = "";
    while (html.length < 300_000 && !/<\/head>/i.test(html)) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
    }
    reader.cancel().catch(() => {});
    return { ...source, image: pageImage(html, url) };
  } catch {
    return source;
  }
}

export const withPreviewImages = (sources) => Promise.all(sources.map(previewImage));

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
