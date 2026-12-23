import { resolveLangSmithGatewayConfig } from "@langchain/core/utils/gateway";
import { ChatOpenAI } from "@langchain/openai";

// Use the same resolver as ChatOpenAI. Never silently send a provider key to a gateway.
export function modelSettings() {
  const gateway = resolveLangSmithGatewayConfig({ providerPath: "openai/v1" });
  if (gateway.baseURL) {
    if (process.env.OPENAI_BASE_URL || process.env.OPENAI_API_BASE)
      throw Error(
        "Remove the direct provider URL when enabling LangSmith Gateway.",
      );
    if (!gateway.apiKey)
      throw Error(
        "Set LANGSMITH_GATEWAY_API_KEY or LANGSMITH_API_KEY for LangSmith Gateway.",
      );
    const url = new URL(gateway.baseURL);
    if (
      url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      )
    )
      throw Error("Use a secure gateway origin.");
  }
  const route = gateway.baseURL
    ? "LangSmith Gateway"
    : process.env.OPENAI_API_KEY
      ? "Direct"
      : "Local demo";
  return { route, model: process.env.GENIE_MODEL || "gpt-6-luna" };
}
export function createChatModel() {
  const { model, route } = modelSettings();
  if (route === "Local demo") throw Error("Model credentials are missing.");
  return new ChatOpenAI({
    model,
    maxRetries: 0,
    timeout: 25000,
    ...(model === "gpt-6.1-terra"
      ? { useResponsesApi: true, modelKwargs: { store: false } }
      : {}),
    ...(model.startsWith("gpt-6-luna")
      ? { useResponsesApi: false, reasoning: { effort: "none" as const } }
      : {}),
  });
}
