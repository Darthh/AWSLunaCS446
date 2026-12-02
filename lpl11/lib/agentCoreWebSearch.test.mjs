import test from "node:test";
import assert from "node:assert/strict";
import { BedrockAgentCoreClient, InvokeWebSearchCommand } from "@aws-sdk/client-bedrock-agentcore";
import { DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { pageImage, searchAgentCore, stockNewsSources } from "./agentCoreWebSearch.mjs";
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

test("stock news keeps dated stories and drops quote pages and SEC filings", async (t) => {
  t.mock.method(BedrockAgentCoreClient.prototype, "send", async () => ({ results: [
    { title: "Nvidia&#39;s drop keeps the market &amp; Nasdaq lower", url: "https://www.latimes.com/a", text: "Story", publishedAt: new Date("2026-11-20T15:00:00Z") },
    { title: "NVIDIA (NVDA) Stock Price, News &amp; Analysis", url: "https://www.marketbeat.com/q", text: "Quote page" },
    { title: "NASDAQ: NVDA Live - Investing.com", url: "https://www.investing.com/live", text: "Ticker page" },
    { title: "Apple Inc. (AAPL) Stock Historical Prices &amp; Data", url: "https://finance.yahoo.com/h", text: "Price table" },
    { title: "Form 8-K", url: "https://www.sec.gov/f", text: "Filing" },
  ] }));
  assert.deepEqual(stockNewsSources(await searchAgentCore("NVIDIA NVDA stock news")), [{
    title: "Nvidia's drop keeps the market & Nasdaq lower",
    url: "https://www.latimes.com/a",
    domain: "latimes.com",
    publisher: "latimes.com",
    publishedDate: "2026-11-20",
    excerpt: "Story",
    image: null,
  }]);
});

test("article preview picture comes from og:image or twitter:image and must be https", () => {
  const page = "https://news.example.com/story/1";
  assert.equal(pageImage(`<meta content='/img/a.jpg?w=1&amp;h=2' property="og:image">`, page), "https://news.example.com/img/a.jpg?w=1&h=2");
  assert.equal(pageImage(`<meta name="twitter:image" content="https://cdn.example.com/t.png">`, page), "https://cdn.example.com/t.png");
  assert.equal(pageImage(`<meta property="og:image" content="http://cdn.example.com/a.jpg"><meta name="twitter:image" content="https://cdn.example.com/b.jpg">`, page), "https://cdn.example.com/b.jpg");
  assert.equal(pageImage(`<meta property="og:image" content="javascript:alert(1)">`, page), null);
  assert.equal(pageImage(`<meta property="og:title" content="No picture">`, page), null);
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
