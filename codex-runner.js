import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { log } from "./logger.js";

const CODEX_BINARY = "codex";
const CODEX_TIMEOUT_MS = 5 * 60 * 1000;
const RAW_OUTPUT_LIMIT = 4000;

function buildResponseSchema() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    properties: {
      content: {
        type: ["string", "null"],
      },
      tool_calls: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            arguments: { type: "object" },
          },
          required: ["id", "name", "arguments"],
        },
      },
    },
    required: ["content", "tool_calls"],
  };
}

function normalizeToolDefinition(tool) {
  return {
    name: tool.function.name,
    description: tool.function.description,
    parameters: tool.function.parameters,
  };
}

function normalizeMessage(message) {
  if (!message) return message;

  if (message.role === "assistant") {
    return {
      role: "assistant",
      content: message.content ?? null,
      tool_calls: (message.tool_calls || []).map((toolCall) => ({
        id: toolCall.id,
        name: toolCall.function?.name,
        arguments: safeJsonParse(toolCall.function?.arguments, {}),
      })),
    };
  }

  if (message.role === "tool") {
    return {
      role: "tool",
      tool_call_id: message.tool_call_id,
      content: safeJsonParse(message.content, message.content),
    };
  }

  return {
    role: message.role,
    content: message.content ?? null,
  };
}

function safeJsonParse(value, fallback) {
  if (typeof value !== "string") return value ?? fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function buildCodexPrompt({ messages, tools, toolChoice }) {
  const normalizedMessages = messages.map(normalizeMessage);
  const normalizedTools = tools.map(normalizeToolDefinition);

  return [
    "You are emulating an OpenAI chat completion with tool calling for an external orchestrator.",
    "Use only the provided messages and tool definitions. Do not inspect the repository, read files, or run shell commands.",
    "Return valid JSON only, with the exact schema supplied by the caller. Do not wrap the JSON in markdown fences.",
    toolChoice === "required"
      ? "You must return at least one tool call in tool_calls for this turn."
      : "Return tool_calls only when a tool is needed. Otherwise return a final user-facing answer in content.",
    "Never fabricate a tool result. Tool outputs arrive later as role=tool messages.",
    "",
    "INPUT",
    JSON.stringify({
      messages: normalizedMessages,
      tools: normalizedTools,
      tool_choice: toolChoice,
    }, null, 2),
  ].join("\n");
}

function waitForChildProcess(child, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`codex exec timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

function summarizeRawOutput(stdout, stderr) {
  const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
  if (!combined) return "";
  return combined.slice(-RAW_OUTPUT_LIMIT);
}

function normalizeCodexResponse(parsedResponse) {
  const toolCalls = (parsedResponse.tool_calls || []).map((toolCall, index) => ({
    id: toolCall.id || `codex_tool_${index + 1}`,
    type: "function",
    function: {
      name: toolCall.name,
      arguments: JSON.stringify(toolCall.arguments || {}),
    },
  }));

  return {
    choices: [
      {
        message: {
          role: "assistant",
          content: parsedResponse.content ?? null,
          tool_calls: toolCalls,
        },
      },
    ],
  };
}

export async function runCodexChatCompletion({
  messages,
  tools,
  model,
  toolChoice = "auto",
  cwd = process.cwd(),
  timeoutMs = CODEX_TIMEOUT_MS,
  spawnFn = spawn,
}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-codex-"));
  const schemaPath = path.join(tempDir, "response-schema.json");
  const outputPath = path.join(tempDir, "last-message.json");
  const prompt = buildCodexPrompt({ messages, tools, toolChoice });

  try {
    fs.writeFileSync(schemaPath, JSON.stringify(buildResponseSchema(), null, 2));

    const args = [
      "exec",
      "--json",
      "--ephemeral",
      "--color",
      "never",
      "--sandbox",
      "read-only",
      "--cd",
      cwd,
      "--model",
      model,
      "--output-schema",
      schemaPath,
      "--output-last-message",
      outputPath,
      "-",
    ];

    const child = spawnFn(CODEX_BINARY, args, {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    const resultPromise = waitForChildProcess(child, timeoutMs);
    child.stdin.end(prompt);
    const { code, stdout, stderr } = await resultPromise;

    if (code !== 0) {
      const rawOutput = summarizeRawOutput(stdout, stderr);
      throw new Error(`codex exec failed with code ${code}${rawOutput ? `\n${rawOutput}` : ""}`);
    }

    if (!fs.existsSync(outputPath)) {
      throw new Error("codex exec completed without writing the final message output.");
    }

    const rawMessage = fs.readFileSync(outputPath, "utf8").trim();
    if (!rawMessage) {
      throw new Error("codex exec returned an empty final message.");
    }

    const parsedResponse = JSON.parse(rawMessage);
    if (toolChoice === "required" && (!parsedResponse.tool_calls || parsedResponse.tool_calls.length === 0)) {
      throw new Error("codex exec did not return a required tool call.");
    }

    return normalizeCodexResponse(parsedResponse);
  } catch (error) {
    log("codex_error", error.message);
    throw error;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
