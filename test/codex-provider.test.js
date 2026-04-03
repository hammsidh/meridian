import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { resolveLlmConfig } from "../config.js";
import { ensureCodexAuth, parseCodexLoginStatus } from "../codex-auth.js";

test("resolveLlmConfig uses Codex defaults when no explicit model is configured", () => {
  const llm = resolveLlmConfig({ llmProvider: "codex" }, {});

  assert.equal(llm.provider, "codex");
  assert.equal(llm.baseUrl, null);
  assert.equal(llm.apiKey, null);
  assert.equal(llm.model, "gpt-5.4");
  assert.equal(llm.managementModel, "gpt-5.4");
  assert.equal(llm.screeningModel, "gpt-5.4");
  assert.equal(llm.generalModel, "gpt-5.4");
});

test("resolveLlmConfig applies per-role model overrides before global fallback", () => {
  const llm = resolveLlmConfig({
    llmProvider: "codex",
    llmModel: "gpt-5.4-mini",
    managementModel: "gpt-5.4",
  }, {});

  assert.equal(llm.managementModel, "gpt-5.4");
  assert.equal(llm.screeningModel, "gpt-5.4-mini");
  assert.equal(llm.generalModel, "gpt-5.4-mini");
});

test("resolveLlmConfig includes explicit fallback provider config", () => {
  const llm = resolveLlmConfig({
    llmProvider: "codex",
    llmFallbackProvider: "openrouter",
    llmFallbackApiKey: "sk-or-test",
    llmFallbackModel: "openrouter/test-model",
  }, {});

  assert.equal(llm.fallback.enabled, true);
  assert.equal(llm.fallback.provider, "openrouter");
  assert.equal(llm.fallback.baseUrl, "https://openrouter.ai/api/v1");
  assert.equal(llm.fallback.apiKey, "sk-or-test");
  assert.equal(llm.fallback.model, "openrouter/test-model");
  assert.equal(llm.fallback.managementModel, "openrouter/test-model");
});

test("parseCodexLoginStatus recognizes authenticated and unauthenticated states", () => {
  const authenticated = parseCodexLoginStatus(`
WARNING: proceeding, even though we could not update PATH: Operation not permitted
Logged in using ChatGPT
  `);
  const unauthenticated = parseCodexLoginStatus("Not logged in");
  const unauthenticatedVerbose = parseCodexLoginStatus("You are not currently logged in.");

  assert.equal(authenticated.ready, true);
  assert.equal(authenticated.status, "authenticated");
  assert.equal(authenticated.message, "Logged in using ChatGPT");
  assert.equal(unauthenticated.ready, false);
  assert.equal(unauthenticated.status, "unauthenticated");
  assert.equal(unauthenticatedVerbose.ready, false);
  assert.equal(unauthenticatedVerbose.status, "unauthenticated");
});

test("ensureCodexAuth returns current status without login when interactive mode is off", async () => {
  const status = await ensureCodexAuth({
    interactive: false,
    execFileFn: async (_command, args) => {
      if (args[0] === "--version") {
        return { stdout: "codex 1.0.0", stderr: "" };
      }

      return { stdout: "Not logged in", stderr: "" };
    },
  });

  assert.equal(status.ready, false);
  assert.equal(status.status, "unauthenticated");
});

test("ensureCodexAuth launches codex login and rechecks status in interactive mode", async () => {
  let statusChecks = 0;
  let loginInvoked = false;

  const status = await ensureCodexAuth({
    interactive: true,
    execFileFn: async (_command, args) => {
      if (args[0] === "--version") {
        return { stdout: "codex 1.0.0", stderr: "" };
      }

      statusChecks += 1;
      if (statusChecks === 1) {
        return { stdout: "Not logged in", stderr: "" };
      }

      return { stdout: "Logged in using ChatGPT", stderr: "" };
    },
    spawnFn: () => {
      loginInvoked = true;
      const child = new EventEmitter();
      setImmediate(() => child.emit("close", 0));
      return child;
    },
  });

  assert.equal(loginInvoked, true);
  assert.equal(status.ready, true);
  assert.equal(status.status, "authenticated");
});
