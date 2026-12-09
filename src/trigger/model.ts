import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

const llmProvider = createOpenAICompatible({
  name: "llm-gateway",
  baseURL: process.env.LLM_BASE_URL ?? "https://openrouter.ai/api/v1",
  apiKey: process.env.LLM_API_KEY ?? process.env.OPENROUTER_API_KEY ?? "",
});

export const chatModel = (modelId?: string): LanguageModel => {
  const raw = process.env.LLM_MODEL_ID ?? modelId ?? "openrouter/free";
  const resolvedModelId = raw.split(",")[0].trim();
  return llmProvider(resolvedModelId) as unknown as LanguageModel;
};
