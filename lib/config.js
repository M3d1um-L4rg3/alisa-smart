/**
 * Конфигурация проекта.
 * Все значения читаются из process.env — никаких секретов в коде.
 */

function intEnv(name, fallback, min = 1, max = 600000) {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function numEnv(name, fallback, min = 0, max = 10) {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function normalizeThinkingLevel(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  if (value === "off" || value === "none" || value === "disable" || value === "disabled") {
    return "";
  }
  if (!value) return "low";
  const allowed = new Set(["minimal", "low", "medium", "high", "xhigh"]);
  return allowed.has(value) ? value : "low";
}

export const DEFAULT_MODEL = "gemini-3.8-flash";
export const DEFAULT_FALLBACK_MODELS = "gemini-3.5-flash-lite,gemini-2.5-flash";

/**
 * Возвращает конфигурацию. Функция (а не константа), чтобы тесты и
 * серверные функции всегда видели актуальные переменные окружения.
 */
export function loadConfig() {
  const model = String(process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const fallbackRaw = process.env.GEMINI_FALLBACK_MODELS ?? DEFAULT_FALLBACK_MODELS;
  const fallbackModels = String(fallbackRaw)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  return {
    version: String(process.env.APP_VERSION || "1.0.0").trim() || "1.0.0",
    webhookPath: "/api/alice",

    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || process.env.gemini_api_key?.trim() || "",
    serperApiKey: process.env.SERPER_API_KEY?.trim() || process.env.serper_api_key?.trim() || "",

    model,
    fallbackModels,
    thinkingLevel: normalizeThinkingLevel(process.env.GEMINI_THINKING_LEVEL),
    maxOutputTokens: intEnv("GEMINI_MAX_OUTPUT_TOKENS", 320, 40, 2000),
    temperature: numEnv("GEMINI_TEMPERATURE", 0.7, 0, 2),
    geminiTimeoutMs: intEnv("GEMINI_TIMEOUT_MS", 2900, 300, 10000),

    searchTimeoutMs: intEnv("SERPER_TIMEOUT_MS", 1000, 200, 5000),

    // Бюджет меньше официальных 4,5 секунд Яндекс Диалогов.
    totalBudgetMs: intEnv("ALICE_BUDGET_MS", 3500, 1000, 4300),

    maxCommandLength: intEnv("MAX_COMMAND_LENGTH", 1000, 50, 2000),
    maxHistoryPairs: intEnv("MAX_HISTORY_PAIRS", 6, 1, 12),
    maxNotes: intEnv("MAX_MEMORY_NOTES", 6, 1, 10),
    noteMaxLength: intEnv("MEMORY_NOTE_MAX_LENGTH", 160, 20, 300),
    stateMaxBytes: 900,

    rateLimitLimit: intEnv("RATE_LIMIT_PER_MINUTE", 30, 1, 600),
    rateLimitWindowMs: intEnv("RATE_LIMIT_WINDOW_MS", 60000, 1000, 600000),
    requestMaxBytes: intEnv("MAX_REQUEST_BYTES", 65536, 1024, 262144),

    aliceSkillId: String(process.env.ALICE_SKILL_ID || "").trim(),
    debug: process.env.DEBUG === "1"
  };
}

export default loadConfig;
