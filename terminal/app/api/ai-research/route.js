import { auth } from "@/auth";
import { checkRateLimit } from "@/lib/rateLimit";
import { searchAgentCore } from "@/lib/agentCoreWebSearch.mjs";
import { reserveClassWebSearch } from "@/lib/classChatBudget.mjs";
import { isOffTopic } from "@/lib/topicGate.mjs";

export async function POST(request) {
  const body = await request.json().catch(() => null);
  if (typeof body?.query !== "string" || !body.query.trim() || body.query.length > 8000) {
    return Response.json({ error: "Enter a research question of up to 8,000 characters." }, { status: 400 });
  }
  // Skip the web search for off topic questions so they never use the daily search budget
  if (isOffTopic(body.query)) return Response.json({ sources: [], offTopic: true }, { headers: { "Cache-Control": "no-store" } });
  const session = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET ? await auth() : null;
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rate = await checkRateLimit(`web-search:chat:${session?.user?.id ?? `ip:${ip}`}`, session?.user?.id ? 60 : 15);
  if (!rate.ok) return Response.json({ error: "Web search limit reached. Try again shortly." }, {
    status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) },
  });
  try {
    if (!await reserveClassWebSearch()) {
      return Response.json({ error: "The daily web search limit has been reached." }, { status: 429 });
    }
    const sources = await searchAgentCore(body.query);
    if (!sources.length) return Response.json({ error: "No web sources were found." }, { status: 404 });
    return Response.json({ sources, retrievedAt: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("AgentCore Web Search failed", error?.name, error?.$metadata?.requestId);
    return Response.json({ error: "Web search is temporarily unavailable." }, { status: 503 });
  }
}
