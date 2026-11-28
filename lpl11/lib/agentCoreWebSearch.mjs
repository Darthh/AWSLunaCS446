import { BedrockAgentCoreClient, InvokeWebSearchCommand } from "@aws-sdk/client-bedrock-agentcore";
import { awsClientOptions } from "./awsAuth.mjs";

// Each call consumes one slot from the shared daily budget. Avoid SDK retries.
const client = new BedrockAgentCoreClient({ ...awsClientOptions(), maxAttempts: 1 });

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
    const excerpt = result.text?.replace(/\s+/g, " ").trim().slice(0, 800);
    if (!url || !["http:", "https:"].includes(url.protocol) || !excerpt || seen.has(url.href)) return [];
    seen.add(url.href);
    return [{
      title: result.title?.trim() || url.hostname,
      url: url.href,
      excerpt,
      publishedDate: result.publishedAt?.toISOString() ?? null,
    }];
  });
}
