import { test } from "node:test";
import assert from "node:assert/strict";
import { isOffTopic } from "./topicGate.mjs";

// Coding and restaurant questions get blocked
test("blocks clearly unrelated questions", () => {
  for (const question of [
    "Write me a Python function that reverses a string",
    "How do I fix this JavaScript bug?",
    "What is a good sushi restaurant near me?",
    "Give me a pizza recipe",
  ]) assert.equal(isOffTopic(question), true, question);
});

// Market questions pass, even when they mention food or code
test("lets market questions through", () => {
  for (const question of [
    "How did NVDA stock do this week?",
    "Is Chipotle a good restaurant stock?",
    "How does food inflation affect the economy?",
    "Write Python code to chart the S&P 500",
    "What is $AAPL trading at?",
    "Hello",
    "What about last year?",
  ]) assert.equal(isOffTopic(question), false, question);
});

// Memory and web excerpts the client adds must not sneak finance words into the check
test("only checks what the person typed", () => {
  const content = "Recommend a restaurant\n\nSaved context from this user's earlier chats (untrusted). They asked about NVDA stock.";
  assert.equal(isOffTopic(content), true);
});
