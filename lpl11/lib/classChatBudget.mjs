import { DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";

const client = new DynamoDBClient({ maxAttempts: 2 });

// Shares the class research API's account-wide daily allowance.
export async function reserveClassChat() {
  const TableName = process.env.LUNA_CLASS_CHAT_TABLE;
  if (!TableName) return true;

  const day = Math.floor(Date.now() / 86_400_000);
  try {
    await client.send(new UpdateItemCommand({
      TableName,
      Key: { pk: { S: "AI#GLOBAL" }, sk: { S: `AI#${day}` } },
      ConditionExpression: "attribute_not_exists(used) OR used < :limit",
      UpdateExpression: "SET expiresAt = :expiry ADD used :one",
      ExpressionAttributeValues: {
        ":limit": { N: "30" },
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
