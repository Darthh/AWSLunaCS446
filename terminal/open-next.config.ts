import type { OpenNextConfig } from "@opennextjs/aws/types/open-next";

const classBuild = process.env.LUNA_CLASS_BUILD === "true";

export default {
  default: { override: classBuild ? { wrapper: "aws-lambda", queue: "dummy", tagCache: "dummy" } : { wrapper: "aws-lambda-streaming" } },
  dangerous: { disableTagCache: classBuild },
} satisfies OpenNextConfig;
