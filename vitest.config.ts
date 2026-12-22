import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    env: {
      LANGSMITH_TRACING: "false",
      LANGCHAIN_TRACING_V2: "false",
      LANGSMITH_GATEWAY: "false",
      LANGSMITH_API_KEY: "",
      LANGSMITH_GATEWAY_API_KEY: "",
      OPENAI_API_KEY: "",
      OPENAI_API_BASE: "",
      OPENAI_BASE_URL: "",
      GENIE_MODEL: "",
      GENIE_MCP_ORIGIN: "",
    },
    globalSetup: ["./packages/db/src/test-setup.ts"],
    fileParallelism: false,
  },
});
