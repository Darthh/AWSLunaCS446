import test from "node:test";
import assert from "node:assert/strict";
import { BedrockAgentCoreClient, InvokeWebSearchCommand } from "@aws-sdk/client-bedrock-agentcore";
import { DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { searchAgentCore } from "./agentCoreWebSearch.mjs";
import { reserveClassChat, reserveClassWebSearch } from "./classChatBudget.mjs";

test("AgentCore search makes one bounded request and keeps valid evidence links", async (t) => {
  const expected = "recent " + "x".repeat(193);
  const link = "https://www.sec.gov/news/example";
  const send = t.mock.method(BedrockAgentCoreClient.prototype, "send", async (command, options) => {
    assert.ok(command instanceof InvokeWebSearchCommand);
    assert.ok(options.abortSignal instanceof AbortSignal);
    assert.deepEqual(command.input, {
      webSearchId: "web-search.v1",
      searchQuery: expected,
      maxResults: 6,
    });
    return { results: [
      { url: link, text: "A source\n excerpt", publishedAt: new Date("2026-11-27T12:00:00Z") },
      { title: "Duplicate", url: link, text: "The same link" },
      { title: "Unlinked", text: "No source URL" },
      { url: "javascript:example", text: "Unsupported link" },
    ] };
  });
  assert.deepEqual(await searchAgentCore("   recent\n   " + "x".repeat(210)), [{
    title: "www.sec.gov",
    url: link,
    excerpt: "A source excerpt",
    publishedDate: "2026-11-27T12:00:00.000Z",
  }]);
  assert.equal(send.mock.callCount(), 1);
});

test("class web search keeps its own atomic 30-attempt budget and fails closed on store errors", async (t) => {
  const previous = process.env.LUNA_CLASS_CHAT_TABLE;
  process.env.LUNA_CLASS_CHAT_TABLE = "class-data-test";
  t.after(() => {
    if (previous === undefined) delete process.env.LUNA_CLASS_CHAT_TABLE;
    else process.env.LUNA_CLASS_CHAT_TABLE = previous;
  });
  const partitions = new Map();
  let outage = false;
  t.mock.method(DynamoDBClient.prototype, "send", async (command) => {
    assert.ok(command instanceof UpdateItemCommand);
    const input = command.input;
    assert.equal(input.TableName, "class-data-test");
    assert.equal(input.ConditionExpression, "attribute_not_exists(used) OR used < :limit");
    assert.equal(input.UpdateExpression, "SET expiresAt = :expiry ADD used :one");
    const pk = input.Key.pk.S;
    assert.ok(input.Key.sk.S.startsWith(pk.split("#")[0] + "#"));
    assert.equal(input.ExpressionAttributeValues[":limit"].N, "30");
    if (outage) throw new Error("DynamoDB unavailable");
    const used = partitions.get(pk) ?? 0;
    if (used === 30) throw Object.assign(new Error("Daily quota exhausted"), { name: "ConditionalCheckFailedException" });
    partitions.set(pk, used + 1);
    return {};
  });

  const decisions = await Promise.all(Array.from({ length: 31 }, reserveClassWebSearch));
  assert.equal(decisions.filter(Boolean).length, 30);
  assert.equal(partitions.get("WEB_SEARCH#GLOBAL"), 30);
  assert.equal(await reserveClassChat(), true);
  assert.equal(partitions.get("AI#GLOBAL"), 1);
  outage = true;
  await assert.rejects(reserveClassWebSearch(), /DynamoDB unavailable/);
});
