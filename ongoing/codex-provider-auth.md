# Codex Provider With Official Auth

## Title
Add a `codex` LLM provider that uses official Codex CLI authentication.

## Context
Meridian currently assumes LLM providers are OpenAI-compatible HTTP endpoints configured through `LLM_BASE_URL`, `LLM_API_KEY`, and model names stored in `user-config.json`. That works for OpenRouter, OpenAI-compatible local servers, and custom endpoints, but it does not cover Codex's official ChatGPT login flow. The new requirement is to let Meridian choose Codex as a provider, perform official Codex CLI login when needed, and run model requests through Codex without storing ChatGPT session tokens in business config.

## Functionality
- Add `codex` as a selectable provider in `setup.js`.
- Persist `llmProvider: "codex"` and a resolved `llmModel` in `user-config.json`.
- Validate that the `codex` CLI binary exists before saving a Codex-based setup.
- Run `codex login status` during setup and startup validation.
- If the user selects Codex and no valid session exists, run `codex login` through the official interactive flow.
- Add a dedicated provider adapter so Codex execution does not go through the generic OpenAI client in `agent.js`.
- Keep provider-specific auth logic outside `config.js`; config loading should remain declarative.
- Fail fast with explicit errors when Codex is selected but the CLI is missing, login is missing, or the session is invalid.
- Preserve existing provider behavior for OpenRouter, OpenAI-compatible, local, and custom flows.
- After fallback auth resolution is used, always set the model name explicitly before the first Codex invocation. Resolution order:
- per-role model from config (`managementModel`, `screeningModel`, `generalModel`)
- global `llmModel` from `user-config.json`
- Codex provider default model if no configured model exists

## Proposed Components
- `setup.js`
- adds `codex` to provider choices
- verifies CLI availability and auth status
- stores provider and model configuration
- `config.js`
- continues loading `llmProvider`, `llmModel`, and per-role model overrides
- does not store or materialize Codex session tokens
- `codex-auth.js`
- checks CLI presence
- checks login state
- optionally launches `codex login`
- returns structured auth readiness results
- `codex-runner.js`
- receives final prompt and model name
- invokes `codex exec --json` for structured output handling
- normalizes output into the format expected by the existing agent loop
- `agent.js`
- routes execution by provider
- uses existing OpenAI client for current providers
- uses Codex adapter when `llmProvider === "codex"`

## Data Flow
1. The user runs `setup.js` and selects `codex`.
2. Setup checks whether the `codex` binary is installed.
3. Setup checks `codex login status`.
4. If authentication is missing, setup runs `codex login`.
5. Setup persists `llmProvider`, `llmModel`, and any per-role model overrides.
6. On application startup, provider resolution reads config and chooses the Codex adapter.
7. Before the first Codex request, auth state is revalidated.
8. The adapter resolves the final model name and invokes Codex with that model explicitly.
9. The adapter returns normalized output back to the existing orchestration layer.

## Error Handling
- Missing `codex` binary: block Codex provider activation and show an install instruction.
- `codex login status` failure: treat the provider as unavailable until login succeeds.
- Interactive login failure or cancellation: abort setup without partially enabling Codex.
- Missing model after config fallback: inject the provider default model before request dispatch.
- Unsupported or incomplete `codex exec --json` output: log bounded raw output and stop safely.
- Expired or revoked session at runtime: stop the request and instruct the user to re-run `codex login` or setup.
- No silent fallback to another provider when Codex is configured.

## Acceptance Criteria
- `setup.js` offers `codex` as an LLM provider option.
- Selecting `codex` performs CLI and auth validation before saving config.
- Meridian can start with `llmProvider: "codex"` without requiring `LLM_BASE_URL` or `LLM_API_KEY`.
- Meridian uses a dedicated Codex execution path instead of the generic OpenAI HTTP client.
- Existing providers keep working unchanged.
- The selected Codex model is always explicit, including after fallback auth resolution.
- Runtime errors for missing CLI or invalid login are actionable and deterministic.
- No ChatGPT session token is stored in `user-config.json`.

## Testing
- Unit tests for provider resolution.
- Unit tests for Codex auth status parsing and CLI availability checks.
- Unit tests for final model resolution, including the fallback path that must set a model name.
- Integration tests with mocked shell execution for setup validation and Codex request dispatch.
- No live OAuth tests.

## Dependencies
- `setup.js`
- `config.js`
- `agent.js`
- new provider/auth modules for Codex
- test files near provider resolution and setup flow
