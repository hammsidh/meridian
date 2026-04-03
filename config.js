import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const USER_CONFIG_PATH = path.join(__dirname, "user-config.json");

const u = fs.existsSync(USER_CONFIG_PATH)
  ? JSON.parse(fs.readFileSync(USER_CONFIG_PATH, "utf8"))
  : {};

export const LLM_PROVIDER_DEFAULTS = Object.freeze({
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    models: {
      general: "openrouter/healer-alpha",
      management: "openrouter/healer-alpha",
      screening: "openrouter/hunter-alpha",
    },
  },
  minimax: {
    baseUrl: "https://api.minimax.io/v1",
    models: {
      general: "MiniMax-Text-01",
      management: "MiniMax-Text-01",
      screening: "MiniMax-Text-01",
    },
  },
  openai: {
    baseUrl: "https://api.openai.com/v1",
    models: {
      general: "gpt-4o",
      management: "gpt-4o",
      screening: "gpt-4o",
    },
  },
  local: {
    baseUrl: "http://localhost:1234/v1",
    models: {
      general: "local-model",
      management: "local-model",
      screening: "local-model",
    },
  },
  custom: {
    baseUrl: "",
    models: {
      general: "",
      management: "",
      screening: "",
    },
  },
  codex: {
    baseUrl: null,
    models: {
      general: "gpt-5.4",
      management: "gpt-5.4",
      screening: "gpt-5.4",
    },
  },
});

function normalizeProvider(provider) {
  return LLM_PROVIDER_DEFAULTS[provider] ? provider : "openrouter";
}

export function getProviderDefaultBaseUrl(provider) {
  return LLM_PROVIDER_DEFAULTS[normalizeProvider(provider)].baseUrl;
}

export function getProviderDefaultModel(provider, role = "general") {
  const defaults = LLM_PROVIDER_DEFAULTS[normalizeProvider(provider)].models;
  return defaults[role] ?? defaults.general;
}

export function resolveLlmConfig(userConfig = {}, env = process.env) {
  const toRoleKey = (role) => role[0].toUpperCase() + role.slice(1);
  const provider = normalizeProvider(userConfig.llmProvider ?? env.LLM_PROVIDER ?? "openrouter");
  const roleModel = (role) =>
    userConfig[`${role}Model`]
    ?? userConfig.llmModel
    ?? env.LLM_MODEL
    ?? getProviderDefaultModel(provider, role);

  const baseUrl = provider === "codex"
    ? null
    : userConfig.llmBaseUrl
      ?? env.LLM_BASE_URL
      ?? getProviderDefaultBaseUrl(provider);

  const apiKey = provider === "codex"
    ? null
    : userConfig.llmApiKey
      ?? env.LLM_API_KEY
      ?? (provider === "openrouter" ? env.OPENROUTER_API_KEY : null)
      ?? "";

  const fallbackProviderRaw = userConfig.llmFallbackProvider ?? env.LLM_FALLBACK_PROVIDER ?? null;
  const fallbackProviderNormalized = fallbackProviderRaw ? normalizeProvider(fallbackProviderRaw) : null;
  const fallbackEnabled = !!fallbackProviderNormalized && fallbackProviderNormalized !== provider;

  const fallbackRoleModel = (role) =>
    userConfig[`llmFallback${toRoleKey(role)}Model`]
    ?? userConfig.llmFallbackModel
    ?? env[`LLM_FALLBACK_${role.toUpperCase()}_MODEL`]
    ?? env.LLM_FALLBACK_MODEL
    ?? getProviderDefaultModel(fallbackProviderNormalized || provider, role);

  const fallbackBaseUrl = !fallbackEnabled || fallbackProviderNormalized === "codex"
    ? null
    : userConfig.llmFallbackBaseUrl
      ?? env.LLM_FALLBACK_BASE_URL
      ?? getProviderDefaultBaseUrl(fallbackProviderNormalized);

  const fallbackApiKey = !fallbackEnabled || fallbackProviderNormalized === "codex"
    ? null
    : userConfig.llmFallbackApiKey
      ?? env.LLM_FALLBACK_API_KEY
      ?? (fallbackProviderNormalized === "openrouter" ? env.OPENROUTER_API_KEY : null)
      ?? "";

  return {
    provider,
    baseUrl,
    apiKey,
    model: userConfig.llmModel ?? env.LLM_MODEL ?? getProviderDefaultModel(provider, "general"),
    managementModel: roleModel("management"),
    screeningModel: roleModel("screening"),
    generalModel: roleModel("general"),
    fallback: {
      enabled: fallbackEnabled,
      provider: fallbackEnabled ? fallbackProviderNormalized : null,
      baseUrl: fallbackBaseUrl,
      apiKey: fallbackApiKey,
      model: fallbackEnabled
        ? (userConfig.llmFallbackModel ?? env.LLM_FALLBACK_MODEL ?? getProviderDefaultModel(fallbackProviderNormalized, "general"))
        : null,
      managementModel: fallbackEnabled ? fallbackRoleModel("management") : null,
      screeningModel: fallbackEnabled ? fallbackRoleModel("screening") : null,
      generalModel: fallbackEnabled ? fallbackRoleModel("general") : null,
    },
  };
}

const llmConfig = resolveLlmConfig(u);

// Apply wallet/RPC from user-config if not already in env
if (u.rpcUrl)    process.env.RPC_URL            ||= u.rpcUrl;
if (u.walletKey) process.env.WALLET_PRIVATE_KEY ||= u.walletKey;
if (u.llmModel)  process.env.LLM_MODEL          ||= u.llmModel;
if (llmConfig.baseUrl) process.env.LLM_BASE_URL ||= llmConfig.baseUrl;
if (llmConfig.apiKey)  process.env.LLM_API_KEY  ||= llmConfig.apiKey;
if (u.dryRun !== undefined) process.env.DRY_RUN ||= String(u.dryRun);

export const config = {
  // ─── Risk Limits ─────────────────────────
  risk: {
    maxPositions:    u.maxPositions    ?? 3,
    maxDeployAmount: u.maxDeployAmount ?? 50,
  },

  // ─── Pool Screening Thresholds ───────────
  screening: {
    minFeeActiveTvlRatio: u.minFeeActiveTvlRatio ?? 0.05,
    minTvl:            u.minTvl            ?? 10_000,
    maxTvl:            u.maxTvl            ?? 150_000,
    minVolume:         u.minVolume         ?? 500,
    minOrganic:        u.minOrganic        ?? 60,
    minHolders:        u.minHolders        ?? 500,
    minMcap:           u.minMcap           ?? 150_000,
    maxMcap:           u.maxMcap           ?? 10_000_000,
    minBinStep:        u.minBinStep        ?? 80,
    maxBinStep:        u.maxBinStep        ?? 125,
    timeframe:         u.timeframe         ?? "5m",
    category:          u.category          ?? "trending",
    minTokenFeesSol:   u.minTokenFeesSol   ?? 30,  // global fees paid (priority+jito tips). below = bundled/scam
    maxBundlePct:      u.maxBundlePct      ?? 30,  // max bundle holding % (OKX advanced-info)
    maxBotHoldersPct:  u.maxBotHoldersPct  ?? 30,  // max bot holder addresses % (Jupiter audit)
    maxTop10Pct:       u.maxTop10Pct       ?? 60,  // max top 10 holders concentration
    blockedLaunchpads:  u.blockedLaunchpads  ?? [],  // e.g. ["letsbonk.fun", "pump.fun"]
    minTokenAgeHours:   u.minTokenAgeHours   ?? null, // null = no minimum
    maxTokenAgeHours:   u.maxTokenAgeHours   ?? null, // null = no maximum
    athFilterPct:       u.athFilterPct       ?? null, // e.g. -20 = only deploy if price is >= 20% below ATH
  },

  // ─── Position Management ────────────────
  management: {
    minClaimAmount:        u.minClaimAmount        ?? 5,
    autoSwapAfterClaim:    u.autoSwapAfterClaim    ?? false,
    outOfRangeBinsToClose: u.outOfRangeBinsToClose ?? 10,
    outOfRangeWaitMinutes: u.outOfRangeWaitMinutes ?? 30,
    minVolumeToRebalance:  u.minVolumeToRebalance  ?? 1000,
    stopLossPct:           u.stopLossPct           ?? u.emergencyPriceDropPct ?? -50,
    takeProfitFeePct:      u.takeProfitFeePct      ?? 5,
    minFeePerTvl24h:       u.minFeePerTvl24h       ?? 7,
    minAgeBeforeYieldCheck: u.minAgeBeforeYieldCheck ?? 60, // minutes before low yield can trigger close
    minSolToOpen:          u.minSolToOpen          ?? 0.55,
    deployAmountSol:       u.deployAmountSol       ?? 0.5,
    gasReserve:            u.gasReserve            ?? 0.2,
    positionSizePct:       u.positionSizePct       ?? 0.35,
    // Trailing take-profit
    trailingTakeProfit:    u.trailingTakeProfit    ?? true,
    trailingTriggerPct:    u.trailingTriggerPct    ?? 3,    // activate trailing at X% PnL
    trailingDropPct:       u.trailingDropPct       ?? 1.5,  // close when drops X% from peak
    // SOL mode — positions, PnL, and balances reported in SOL instead of USD
    solMode:               u.solMode               ?? false,
  },

  // ─── Strategy Mapping ───────────────────
  strategy: {
    strategy:  u.strategy  ?? "bid_ask",
    binsBelow: u.binsBelow ?? 69,
  },

  // ─── Scheduling ─────────────────────────
  schedule: {
    managementIntervalMin:  u.managementIntervalMin  ?? 10,
    screeningIntervalMin:   u.screeningIntervalMin   ?? 30,
    healthCheckIntervalMin: u.healthCheckIntervalMin ?? 60,
  },

  // ─── LLM Settings ──────────────────────
  llm: {
    provider: llmConfig.provider,
    model: llmConfig.model,
    baseUrl: llmConfig.baseUrl,
    apiKey: llmConfig.apiKey,
    fallback: llmConfig.fallback,
    temperature: u.temperature ?? 0.373,
    maxTokens:   u.maxTokens   ?? 4096,
    maxSteps:    u.maxSteps    ?? 20,
    managementModel: llmConfig.managementModel,
    screeningModel:  llmConfig.screeningModel,
    generalModel:    llmConfig.generalModel,
  },

  // ─── Darwinian Signal Weighting ───────
  darwin: {
    enabled:        u.darwinEnabled     ?? true,
    windowDays:     u.darwinWindowDays  ?? 60,
    recalcEvery:    u.darwinRecalcEvery ?? 5,    // recalc every N closes
    boostFactor:    u.darwinBoost       ?? 1.05,
    decayFactor:    u.darwinDecay       ?? 0.95,
    weightFloor:    u.darwinFloor       ?? 0.3,
    weightCeiling:  u.darwinCeiling     ?? 2.5,
    minSamples:     u.darwinMinSamples  ?? 10,
  },

  // ─── Common Token Mints ────────────────
  tokens: {
    SOL:  "So11111111111111111111111111111111111111112",
    USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  },
};

/**
 * Compute the optimal deploy amount for a given wallet balance.
 * Scales position size with wallet growth (compounding).
 *
 * Formula: clamp(deployable × positionSizePct, floor=deployAmountSol, ceil=maxDeployAmount)
 *
 * Examples (defaults: gasReserve=0.2, positionSizePct=0.35, floor=0.5):
 *   0.8 SOL wallet → 0.6 SOL deploy  (floor)
 *   2.0 SOL wallet → 0.63 SOL deploy
 *   3.0 SOL wallet → 0.98 SOL deploy
 *   4.0 SOL wallet → 1.33 SOL deploy
 */
export function computeDeployAmount(walletSol) {
  const reserve  = config.management.gasReserve      ?? 0.2;
  const pct      = config.management.positionSizePct ?? 0.35;
  const floor    = config.management.deployAmountSol;
  const ceil     = config.risk.maxDeployAmount;
  const deployable = Math.max(0, walletSol - reserve);
  const dynamic    = deployable * pct;
  const result     = Math.min(ceil, Math.max(floor, dynamic));
  return parseFloat(result.toFixed(2));
}

/**
 * Reload user-config.json and apply updated screening thresholds to the
 * in-memory config object. Called after threshold evolution so the next
 * agent cycle uses the evolved values without a restart.
 */
export function reloadScreeningThresholds() {
  if (!fs.existsSync(USER_CONFIG_PATH)) return;
  try {
    const fresh = JSON.parse(fs.readFileSync(USER_CONFIG_PATH, "utf8"));
    const s = config.screening;
    if (fresh.minFeeActiveTvlRatio != null) s.minFeeActiveTvlRatio = fresh.minFeeActiveTvlRatio;
    if (fresh.minOrganic     != null) s.minOrganic     = fresh.minOrganic;
    if (fresh.minHolders     != null) s.minHolders     = fresh.minHolders;
    if (fresh.minMcap        != null) s.minMcap        = fresh.minMcap;
    if (fresh.maxMcap        != null) s.maxMcap        = fresh.maxMcap;
    if (fresh.minTvl         != null) s.minTvl         = fresh.minTvl;
    if (fresh.maxTvl         != null) s.maxTvl         = fresh.maxTvl;
    if (fresh.minVolume      != null) s.minVolume      = fresh.minVolume;
    if (fresh.minBinStep     != null) s.minBinStep     = fresh.minBinStep;
    if (fresh.maxBinStep     != null) s.maxBinStep     = fresh.maxBinStep;
    if (fresh.timeframe         != null) s.timeframe         = fresh.timeframe;
    if (fresh.category          != null) s.category          = fresh.category;
    if (fresh.minTokenAgeHours  !== undefined) s.minTokenAgeHours = fresh.minTokenAgeHours;
    if (fresh.maxTokenAgeHours  !== undefined) s.maxTokenAgeHours = fresh.maxTokenAgeHours;
    if (fresh.athFilterPct      !== undefined) s.athFilterPct     = fresh.athFilterPct;
    if (fresh.maxBundlePct      != null) s.maxBundlePct     = fresh.maxBundlePct;
    if (fresh.maxBotHoldersPct  != null) s.maxBotHoldersPct = fresh.maxBotHoldersPct;
  } catch { /* ignore */ }
}
