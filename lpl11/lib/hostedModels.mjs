export const HOSTED_MODELS = [
  { id: "aws-gpt", label: "GPT-OSS 120B · AWS", detail: "OpenAI · live market tools" },
  { id: "aws-claude", label: "Claude Sonnet 4.6 · AWS", detail: "Anthropic · live market tools" },
];

export const DEFAULT_HOSTED_MODEL = HOSTED_MODELS[0].id;

export function hostedModel(id, env = process.env) {
  switch (id) {
    case "aws-gpt":
      return { provider: "bedrock", model: env.BEDROCK_GPT_MODEL_ID || "openai.gpt-oss-120b-1:0" };
    case "aws-claude":
      return { provider: "bedrock", model: env.BEDROCK_CLAUDE_MODEL_ID || "us.anthropic.claude-sonnet-4-6" };
    default:
      return null;
  }
}

export function backupModel(id, env = process.env) {
  if (!hostedModel(id, env)) return null;
  const backup = HOSTED_MODELS.find((option) => option.id !== id);
  return { ...backup, ...hostedModel(backup.id, env) };
}
