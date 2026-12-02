import { DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { awsClientOptions } from "./awsAuth.mjs";
import { checkRateLimitInMemory } from "./rateLimit.js";

const dayMs = 86_400_000;
const client = new DynamoDBClient({ ...awsClientOptions(), maxAttempts: 2 });

async function reserveDailyRequest(TableName, category, day, limit = 30) {
  try {
    await client.send(new UpdateItemCommand({
      TableName,
      Key: { pk: { S: category + "#GLOBAL" }, sk: { S: category + "#" + day } },
      ConditionExpression: "attribute_not_exists(used) OR used < :limit",
      UpdateExpression: "SET expiresAt = :expiry ADD used :one",
      ExpressionAttributeValues: {
        ":limit": { N: String(limit) },
        ":expiry": { N: String((day + 2) * 86_400) },
        ":one": { N: "1" },
      },
    }));
    return true;
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

// Shares the class research API's account-wide daily allowance.
export async function reserveClassChat() {
  const table = process.env.LUNA_CLASS_CHAT_TABLE;
  return table ? reserveDailyRequest(table, "AI", Math.floor(Date.now() / dayMs)) : true;
}

async function reserveSearch(category, limit) {
  const now = Date.now();
  const day = Math.floor(now / dayMs);
  const table = process.env.LUNA_CLASS_CHAT_TABLE;
  if (table) return reserveDailyRequest(table, category, day, limit);
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) throw new Error("The web search quota table is missing.");
  return checkRateLimitInMemory("local-" + category + ":" + day, limit, dayMs, now).ok;
}

// Chat (30) and stock-page news (100) together stay under AgentCore's 5,000 free searches a month.
export const reserveClassWebSearch = () => reserveSearch("WEB_SEARCH", 30);
export const reserveClassNewsSearch = () => reserveSearch("NEWS", 100);
