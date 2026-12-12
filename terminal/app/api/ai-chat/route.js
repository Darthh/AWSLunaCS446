import { TOOLS, TOOL_SCHEMA, systemPrompt } from "@/lib/financialAgentTools.mjs";
import { auth } from "@/auth";
import { checkRateLimit } from "@/lib/rateLimit";
import { DEFAULT_HOSTED_MODEL, HOSTED_MODELS, backupModel, hostedModel } from "@/lib/hostedModels.mjs";
import { awsChatError } from "@/lib/awsAuth.mjs";
import { planAws, answerAws } from "@/lib/awsChat.mjs";
import { classifyAwsError, logAwsFailure, withFailover } from "@/lib/awsErrors.mjs";
import { reserveClassChat } from "@/lib/classChatBudget.mjs";
import { OFF_TOPIC_REPLY, isOffTopic } from "@/lib/topicGate.mjs";
import { invokeAgent } from "@/lib/agentCoreClient.mjs";
import { researchIdentity, sessionId } from "@/lib/agentIdentity.mjs";
import { objectKey, readJson } from "@/lib/agentResearch.mjs";
import { prisma } from "@/lib/prisma";
import { ACCOUNT_TOOL_SCHEMA, WORKSPACE_INSTRUCTIONS, readAccountWorkspace, draftDocument, localWorkspaceMessages } from "@/lib/accountWorkspace.mjs";

const ANON_LIMIT = 15;
const USER_LIMIT = 100;

function line(t, v) {
  return new TextEncoder().encode(JSON.stringify({ t, v }) + "\n");
}

export async function POST(request) {
  const session = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET ? await auth() : null;
  const userId = session?.user?.id;
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rate = await checkRateLimit("lilo:" + (userId ?? "ip:" + ip), userId ? USER_LIMIT : ANON_LIMIT);
  if (!rate.ok) {
    return Response.json({ error: "You have reached the hourly question limit. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Bad request body." }, { status: 400 });
  }

  const messages = (Array.isArray(body?.messages) ? body.messages : [])
    .filter((m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 16000) }));
  if (messages.at(-1)?.role !== "user") {
    return Response.json({ error: "Send a user message." }, { status: 400 });
  }
  // Off topic questions get one fixed reply, with no AI call and no daily AI budget used
  if (isOffTopic(messages.at(-1).content)) {
    return new Response(line("text", OFF_TOPIC_REPLY), {
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const requestedModel = typeof body?.model === "string" ? body.model : DEFAULT_HOSTED_MODEL;
  const config = hostedModel(requestedModel);
  if (!config) return Response.json({ error: "That hosted model is not available." }, { status: 400 });

  const question = messages.at(-1).content;
  const account = userId ? await readAccountWorkspace(prisma, userId, question) : null;
  const system = systemPrompt() + (userId
    ? "\n" + WORKSPACE_INSTRUCTIONS + "\n<account_workspace>" + JSON.stringify(account) + "</account_workspace>"
    : "");
  const tools = userId ? [...TOOL_SCHEMA, ...ACCOUNT_TOOL_SCHEMA] : TOOL_SCHEMA;
  const runners = userId ? {
    ...TOOLS,
    find_account_data: async ({ query }) => readAccountWorkspace(prisma, userId, String(query).slice(0, 8000)),
    create_account_document: async (input) => ({ draft: draftDocument(input), status: "draft" }),
  } : TOOLS;

  const documentIds = Array.isArray(body.documentIds) ? body.documentIds.slice(0, 8) : [];
  const useAgent = documentIds.length > 0 && Boolean(process.env.AGENTCORE_RUNTIME_ARN);
  const identityInfo = useAgent ? researchIdentity(request, userId) : null;
  if (documentIds.length) {
    if (!useAgent) return Response.json({ error: "Document chat requires a deployed AWS agent." }, { status: 503 });
    for (const id of documentIds) {
      const job = await Promise.resolve().then(() => readJson(objectKey(identityInfo.owner, id))).catch(() => null);
      if (job?.status !== "ready" || job.kind !== "document") {
        return Response.json({ error: "An attached document is unavailable or still processing." }, { status: 409 });
      }
    }
  }

  try {
    if (!await reserveClassChat()) {
      return Response.json({ error: "The class deployment has reached its daily AI limit. Try again tomorrow UTC." }, { status: 429 });
    }
  } catch (error) {
    console.error("Class AI quota check failed", error?.name);
    return Response.json({ error: "Hosted chat is temporarily unavailable. Try again shortly." }, { status: 503 });
  }

  // The class HTTP API allows 29 seconds. Leave time to return a useful error.
  const signal = process.env.LUNA_CLASS_CHAT_TABLE ? AbortSignal.timeout(24_000) : undefined;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (t, v) => controller.enqueue(line(t, v));
      let streamed = false;
      const backup = useAgent ? null : backupModel(requestedModel);
      let answeredBy = config;
      const onAws = async (stage, attempt) => {
        const { value, config: used } = await withFailover({
          primary: answeredBy, backup, stage, attempt, canSwitch: () => !streamed && !signal?.aborted,
        });
        answeredBy = used;
        return value;
      };
      const sendAnswerText = (delta) => {
        if (!streamed) {
          send("model", answeredBy.model);
          if (answeredBy !== config) {
            const asked = HOSTED_MODELS.find((model) => model.id === requestedModel)?.label;
            send("text", "_" + asked + " was unavailable, so " + answeredBy.label + " answered._\n\n");
          }
        }
        streamed = true;
        send("text", delta);
      };

      try {
        if (useAgent) {
          await invokeAgent({ model: requestedModel, messages: localWorkspaceMessages(messages, account), owner: identityInfo.owner, documentIds },
            sessionId(identityInfo.owner, typeof body.conversationId === "string" ? body.conversationId.slice(0, 100) : crypto.randomUUID()),
            (event) => {
              if (event.t === "text") streamed = true;
              if (["text", "data", "error"].includes(event.t)) send(event.t, event.v);
            });
          return;
        }

        const calls = await onAws("plan", async (model) => {
          const planned = await planAws(model, system, messages, tools, { signal });
          if (!planned.length) {
            throw Object.assign(new Error("Bedrock returned no research tool calls."), { name: "MissingToolCalls" });
          }
          return planned;
        });
        messages.push({ role: "assistant", content: calls });
        const results = await Promise.all(calls.map(async (call, index) => {
          const run = Object.hasOwn(runners, call.name) ? runners[call.name] : null;
          const result = index >= 4 ? { error: "Tool limit reached; ask a narrower question." }
            : run ? await run(call.input).catch((error) => ({ error: String(error.message || error) }))
              : { error: "Unsupported research tool." };
          if (call.name !== "no_data_needed") send("data", { tool: call.name, args: call.input, result });
          return { type: "tool_result", tool_use_id: call.id, content: JSON.stringify(result), is_error: Boolean(result.error) };
        }));
        messages.push({ role: "user", content: results });
        await onAws("answer", (model) => answerAws(model, system, messages, tools, sendAnswerText, { signal }));
      } catch (error) {
        if (error?.name === "GuardrailIntervened" && !streamed) {
          send("text", error.message);
          return;
        }
        if (useAgent) logAwsFailure(error, config, "agentcore");
        const failure = classifyAwsError(error);
        send("error", streamed ? "The hosted answer was cut off. Try again."
          : failure.kind === "credentials" ? awsChatError(error) : failure.message);
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      ...(identityInfo?.cookie ? { "Set-Cookie": identityInfo.cookie } : {}),
    },
  });
}
