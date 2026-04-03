import { execFile, spawn } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
const CODEX_BINARY = "codex";
const CODEX_WARNING_PREFIX = "WARNING: proceeding, even though we could not update PATH:";

function cleanCodexOutput(text = "") {
  return text
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line && !line.startsWith(CODEX_WARNING_PREFIX))
    .join("\n")
    .trim();
}

function getCommandFailureMessage(command, error) {
  const detail = cleanCodexOutput(`${error.stdout || ""}\n${error.stderr || ""}`) || error.message;
  return `${command} failed: ${detail}`;
}

export function parseCodexLoginStatus(output = "") {
  const message = cleanCodexOutput(output);

  if (!message) {
    return {
      ready: false,
      authenticated: false,
      message: "Codex login status returned no output.",
      status: "unknown",
    };
  }

  if (
    /not\s+(?:currently\s+)?logged\s+in|logged\s*out|login\s+required|no\s+login/i.test(message)
  ) {
    return {
      ready: false,
      authenticated: false,
      message,
      status: "unauthenticated",
    };
  }

  if (/logged in/i.test(message)) {
    return {
      ready: true,
      authenticated: true,
      message,
      status: "authenticated",
    };
  }

  return {
    ready: false,
    authenticated: false,
    message,
    status: "unknown",
  };
}

async function runExecFile(command, args, options = {}, execFileFn = execFileAsync) {
  return execFileFn(command, args, { ...options, encoding: "utf8" });
}

export async function checkCodexCliAvailability({ execFileFn = execFileAsync } = {}) {
  try {
    const { stdout, stderr } = await runExecFile(CODEX_BINARY, ["--version"], {}, execFileFn);
    return {
      available: true,
      command: CODEX_BINARY,
      version: cleanCodexOutput(`${stdout}\n${stderr}`) || "unknown",
    };
  } catch (error) {
    return {
      available: false,
      command: CODEX_BINARY,
      message: `Codex CLI is required but not available. Install Codex and ensure \`${CODEX_BINARY}\` is on PATH.`,
      detail: getCommandFailureMessage("codex --version", error),
    };
  }
}

export async function getCodexLoginStatus({ execFileFn = execFileAsync } = {}) {
  const cli = await checkCodexCliAvailability({ execFileFn });
  if (!cli.available) {
    return {
      ready: false,
      authenticated: false,
      status: "cli_missing",
      message: cli.message,
      detail: cli.detail,
    };
  }

  try {
    const { stdout, stderr } = await runExecFile(CODEX_BINARY, ["login", "status"], {}, execFileFn);
    return {
      ...parseCodexLoginStatus(`${stdout}\n${stderr}`),
      command: CODEX_BINARY,
    };
  } catch (error) {
    const parsed = parseCodexLoginStatus(`${error.stdout || ""}\n${error.stderr || ""}`);
    if (parsed.status !== "unknown") {
      return {
        ...parsed,
        command: CODEX_BINARY,
      };
    }

    return {
      ready: false,
      authenticated: false,
      status: "status_error",
      message: "Unable to verify Codex login status.",
      detail: getCommandFailureMessage("codex login status", error),
      command: CODEX_BINARY,
    };
  }
}

function waitForChildProcess(child) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve(code));
  });
}

export async function runCodexLogin({ spawnFn = spawn } = {}) {
  const child = spawnFn(CODEX_BINARY, ["login"], {
    stdio: "inherit",
  });

  const exitCode = await waitForChildProcess(child);
  if (exitCode !== 0) {
    throw new Error(`codex login exited with code ${exitCode}`);
  }
}

export async function ensureCodexAuth({ interactive = false, execFileFn = execFileAsync, spawnFn = spawn } = {}) {
  const status = await getCodexLoginStatus({ execFileFn });
  if (status.ready) return status;
  if (!interactive) return status;
  if (status.status === "cli_missing") return status;

  await runCodexLogin({ spawnFn });
  const refreshedStatus = await getCodexLoginStatus({ execFileFn });

  if (refreshedStatus.ready) return refreshedStatus;

  return {
    ...refreshedStatus,
    message: refreshedStatus.message || "Codex login did not complete successfully.",
  };
}
