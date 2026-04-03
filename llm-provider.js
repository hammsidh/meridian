import OpenAI from "openai";
import { config } from "./config.js";
import { ensureCodexAuth } from "./codex-auth.js";
import { runCodexChatCompletion } from "./codex-runner.js";
import { log } from "./logger.js";

let openAiClient = null;
let fallbackOpenAiClient = null;
let providerReadyPromise = null;

function getOpenAiClient() {
  if (openAiClient) return openAiClient;

  openAiClient = new OpenAI({
    baseURL: config.llm.baseUrl,
    apiKey: config.llm.apiKey,
    timeout: 5 * 60 * 1000,
  });

  return openAiClient;
}

function getFallbackOpenAiClient() {
  if (fallbackOpenAiClient) return fallbackOpenAiClient;
  if (!config.llm.fallback?.baseUrl) {
    throw new Error("Fallback provider is missing llmFallbackBaseUrl.");
  }

  fallbackOpenAiClient = new OpenAI({
    baseURL: config.llm.fallback.baseUrl,
    apiKey: config.llm.fallback.apiKey || undefined,
    timeout: 5 * 60 * 1000,
  });

  return fallbackOpenAiClient;
}

function getRoleKey(agentType = "GENERAL") {
  switch (agentType) {
    case "MANAGER":
      return "management";
    case "SCREENER":
      return "screening";
    default:
      return "general";
  }
}

export function resolveAgentModel(agentType = "GENERAL", preferredModel = null, llmSettings = config.llm) {
  if (preferredModel) return preferredModel;

  const roleKey = getRoleKey(agentType);
  const roleModelKey = `${roleKey}Model`;

  return llmSettings[roleModelKey] ?? llmSettings.model;
}

function isCodexRateLimitError(error) {
  const message = `${error?.message || ""} ${error?.stderr || ""} ${error?.stdout || ""}`.toLowerCase();
  return /rate\s*limit|quota|too\s*many\s*requests|\b429\b|limit\s*exceeded/.test(message);
}

export async function ensureLlmProviderReady({ interactive = false, force = false } = {}) {
  if (config.llm.provider !== "codex") {
    return { ready: true, provider: config.llm.provider };
  }

  if (!force && providerReadyPromise) {
    return providerReadyPromise;
  }

  providerReadyPromise = ensureCodexAuth({ interactive }).then((status) => {
    if (!status.ready) {
      const detail = status.detail ? ` ${status.detail}` : "";
      throw new Error(`Codex provider is not ready. ${status.message}.${detail}`.trim());
    }

    return {
      ready: true,
      provider: "codex",
      message: status.message,
    };
  }).catch((error) => {
    providerReadyPromise = null;
    throw error;
  });

  return providerReadyPromise;
}

async function createOpenAiCompatibleCompletion({
  client,
  model,
  messages,
  tools,
  toolChoice,
  temperature,
  maxTokens,
}) {
  return client.chat.completions.create({
    model,
    messages,
    tools,
    tool_choice: toolChoice,
    temperature,
    max_tokens: maxTokens,
  });
}

export async function createChatCompletion({
  agentType,
  model,
  messages,
  tools,
  toolChoice,
  temperature,
  maxTokens,
}) {
  const resolvedModel = resolveAgentModel(agentType, model);

  if (config.llm.provider === "codex") {
    await ensureLlmProviderReady();
    try {
      const response = await runCodexChatCompletion({
        messages,
        tools,
        model: resolvedModel,
        toolChoice,
      });

      return { response, model: resolvedModel };
    } catch (error) {
      const fallback = config.llm.fallback;
      const canFallback = fallback?.enabled
        && fallback.provider
        && fallback.provider !== "codex";
      if (!canFallback || !isCodexRateLimitError(error)) {
        throw error;
      }

      const fallbackModel = resolveAgentModel(agentType, null, fallback);
      log("agent_warn", `Codex rate limit hit; falling back to ${fallback.provider} (${fallbackModel})`);
      const fallbackResponse = await createOpenAiCompatibleCompletion({
        client: getFallbackOpenAiClient(),
        model: fallbackModel,
        messages,
        tools,
        toolChoice,
        temperature,
        maxTokens,
      });

      return {
        response: fallbackResponse,
        model: fallbackModel,
        provider: fallback.provider,
        fallbackUsed: true,
      };
    }
  }

  const response = await createOpenAiCompatibleCompletion({
    client: getOpenAiClient(),
    model: resolvedModel,
    messages,
    tools,
    toolChoice,
    temperature,
    maxTokens,
  });

  return { response, model: resolvedModel };
}
