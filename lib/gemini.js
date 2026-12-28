/**
 * Интеграция с Google Gemini через REST generateContent.
 * Модель по умолчанию — gemini-3.8-flash (стабильная, есть бесплатный тариф).
 *
 * Важно:
 * - safetySettings не передаются вообще, поэтому фильтры безопасности Gemini
 *   остаются включёнными;
 * - при таймауте/ошибке 404/429 модель пытается переключиться на запасную
 *   из GEMINI_FALLBACK_MODELS, но только пока остаётся бюджет времени.
 */

import { fetchJson } from "./http.js";
import { AppError, QuotaError, SafetyError, TimeoutError } from "./errors.js";

const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

function cleanModel(model) {
  return String(model || "").trim();
}

function toRole(role) {
  return role === "model" || role === "a" || role === "assistant" ? "model" : "user";
}

export function buildContents(history = [], userText = "") {
  const contents = [];
  for (const entry of history) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const role = toRole(entry[0]);
    const text = String(entry[1] ?? "").trim();
    if (!text) continue;
    contents.push({ role, parts: [{ text: text.slice(0, 700) }] });
  }
  contents.push({ role: "user", parts: [{ text: userText }] });
  return contents;
}

export function buildGeminiRequest({
  system = "",
  history = [],
  userText = "",
  model = "gemini-3.8-flash",
  thinkingLevel = "",
  maxOutputTokens = 320,
  temperature = 0.7
}) {
  const safeModel = cleanModel(model) || "gemini-3.8-flash";
  const generationConfig = {
    temperature,
    topP: 0.95,
    maxOutputTokens
  };
  if (thinkingLevel) {
    generationConfig.thinkingConfig = { thinkingLevel };
  }

  const body = {
    contents: buildContents(history, userText),
    generationConfig
  };
  if (system) {
    body.systemInstruction = { parts: [{ text: system }] };
  }

  return {
    url: `${GEMINI_ENDPOINT}/${encodeURIComponent(safeModel)}:generateContent`,
    body
  };
}

export function extractGeminiText(data) {
  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason && blockReason !== "BLOCK_REASON_UNSPECIFIED") {
    throw new SafetyError(`Запрос заблокирован: ${blockReason}`);
  }

  const candidate = Array.isArray(data?.candidates) ? data.candidates[0] : null;
  if (candidate?.finishReason === "SAFETY") {
    throw new SafetyError("Ответ заблокирован фильтром безопасности");
  }
  if (candidate?.finishReason === "PROHIBITED_CONTENT" || candidate?.finishReason === "BLOCKLIST") {
    throw new SafetyError("Ответ заблокирован фильтром безопасности");
  }

  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const text = parts
    .filter((part) => !part?.thought)
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("")
    .trim();

  if (!text) {
    throw new AppError("Gemini вернул пустой ответ", { code: "EMPTY_RESPONSE" });
  }
  return text;
}

function isRetryableModelError(error) {
  if (!error) return false;
  if (error.code === "TIMEOUT") return false;
  if (error.status === 404 || error.status === 429) return true;
  if (error.status === 400) {
    return /model|not found|does not support|unsupported|thinking|thinkinglevel/i.test(
      String(error.message || "")
    );
  }
  return false;
}

async function callGeminiOnce({ url, body, apiKey, timeoutMs, label }) {
  const data = await fetchJson(url, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "Content-Type": "application/json"
    },
    body,
    timeoutMs,
    label
  });
  return {
    text: extractGeminiText(data),
    usage: data?.usageMetadata || null,
    model: data?.modelVersion || ""
  };
}

/**
 * @param {object} params
 * @param {string} params.apiKey
 * @param {string} params.system
 * @param {Array<[string,string]>} params.history
 * @param {string} params.userText
 * @param {string[]} params.models
 * @param {string} params.thinkingLevel
 * @param {number} params.maxOutputTokens
 * @param {number} params.temperature
 * @param {number} params.deadline абсолютное время в мс (Date.now()+budget)
 * @param {number} params.timeoutMs
 */
export async function askGemini(params) {
  const {
    apiKey,
    system,
    history,
    userText,
    models = [],
    thinkingLevel = "",
    maxOutputTokens = 320,
    temperature = 0.7,
    deadline = Date.now() + 3000,
    timeoutMs = 3000
  } = params;

  if (!apiKey) {
    throw new AppError("GEMINI_API_KEY не задан", {
      code: "CONFIG",
      userMessage:
        "Извините, нейросеть пока не подключена. Попросите владельца добавить ключ Gemini в настройках проекта."
    });
  }

  const uniqueModels = [...new Set(models.map(cleanModel).filter(Boolean))];
  if (!uniqueModels.length) uniqueModels.push("gemini-3.8-flash");

  let lastError = null;

  for (const model of uniqueModels) {
    const remaining = deadline - Date.now();
    if (remaining < 650) {
      throw lastError instanceof TimeoutError
        ? lastError
        : new TimeoutError("Не осталось времени на запрос к Gemini");
    }

    const budget = Math.max(400, Math.min(timeoutMs, remaining - 200));
    const { url, body } = buildGeminiRequest({
      system,
      history,
      userText,
      model,
      thinkingLevel,
      maxOutputTokens,
      temperature
    });

    try {
      return await callGeminiOnce({
        url,
        body,
        apiKey,
        timeoutMs: budget,
        label: `Gemini ${model}`
      });
    } catch (error) {
      lastError = error;

      // Некоторые модели не принимают thinkingConfig — повторяем без него.
      if (
        body.generationConfig.thinkingConfig &&
        error?.status === 400 &&
        /thinking|thinkinglevel|unsupported/i.test(String(error.message || ""))
      ) {
        const retryRemaining = deadline - Date.now();
        if (retryRemaining > 650) {
          const retryBudget = Math.max(400, Math.min(timeoutMs, retryRemaining - 200));
          delete body.generationConfig.thinkingConfig;
          try {
            return await callGeminiOnce({
              url,
              body,
              apiKey,
              timeoutMs: retryBudget,
              label: `Gemini ${model}`
            });
          } catch (retryError) {
            lastError = retryError;
          }
        }
      }

      if (!isRetryableModelError(lastError)) {
        if (lastError?.status === 429) throw new QuotaError(String(lastError.message || ""));
        throw lastError;
      }
    }
  }

  if (lastError?.status === 429) {
    throw new QuotaError(String(lastError.message || "Gemini: 429"));
  }
  throw lastError || new AppError("Gemini: не удалось получить ответ", { code: "GEMINI_ERROR" });
}

/** Проверка ключа Gemini без генерации — список моделей бесплатный. */
export async function checkGemini(apiKey, { timeoutMs = 2500 } = {}) {
  if (!apiKey) return { ok: false, configured: false, error: "key_missing" };
  try {
    await fetchJson(`${GEMINI_ENDPOINT}?pageSize=1`, {
      method: "GET",
      headers: { "x-goog-api-key": apiKey },
      timeoutMs,
      label: "Gemini models"
    });
    return { ok: true, configured: true };
  } catch (error) {
    return {
      ok: false,
      configured: true,
      error: error?.code || "error",
      status: error?.status || 0
    };
  }
}

export default askGemini;
