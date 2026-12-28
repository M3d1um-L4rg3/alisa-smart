/**
 * HTTP-клиент с жёстким таймаутом и безопасной обработкой ответов.
 * Использует встроенный fetch Node.js 20 — внешние зависимости не нужны.
 */

import { AppError, TimeoutError } from "./errors.js";

const MAX_ERROR_SNIPPET = 300;

function snippet(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ERROR_SNIPPET);
}

/**
 * Вырезает секреты из любых диагностических сообщений.
 * Ключи никогда не должны попадать в логи или ответ пользователю.
 */
export function redactSecrets(text, secrets = []) {
  let result = String(text || "");
  for (const secret of secrets) {
    if (secret && secret.length >= 8) {
      result = result.split(secret).join("***");
    }
  }
  return result;
}

/**
 * POST/GET JSON с AbortController.
 * @param {string} url
 * @param {{method?: string, headers?: Record<string,string>, body?: unknown, timeoutMs?: number, label?: string}} options
 */
export async function fetchJson(url, options = {}) {
  const { method = "GET", headers = {}, body, timeoutMs = 5000, label = "HTTP" } = options;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new AppError(`${label}: некорректный таймаут`, { code: "BAD_TIMEOUT" });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method,
      headers: {
        Accept: "application/json",
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });

    const raw = await response.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const message = snippet(
        data?.error?.message || data?.message || raw || `HTTP ${response.status}`
      );
      throw new AppError(`${label} ${response.status}: ${message}`, {
        code: "HTTP_ERROR",
        status: response.status,
        data
      });
    }

    return data;
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new TimeoutError(`${label}: таймаут ${timeoutMs} мс`);
    }
    if (error instanceof AppError) throw error;
    throw new AppError(`${label}: ошибка сети — ${error?.message || "неизвестно"}`, {
      code: "NETWORK_ERROR"
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Читает тело запроса с ограничением размера.
 * Нужно только если платформа не распарсила тело сама.
 */
export async function readJsonBody(req, maxBytes = 65536) {
  if (req.body !== undefined && req.body !== null) return req.body;

  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      throw new AppError("Тело запроса слишком большое", { code: "PAYLOAD_TOO_LARGE", status: 413 });
    }
    chunks.push(buffer);
  }

  if (!chunks.length) return null;
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("Некорректный JSON", { code: "INVALID_JSON", status: 400 });
  }
}
