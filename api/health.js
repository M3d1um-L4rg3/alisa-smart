/**
 * Реальная проверка состояния проекта для страницы index.html.
 *
 * Без deep=1 — мгновенный ответ (наличие ключей, версия, регион).
 * С deep=1 — живые проверки: список моделей Gemini (бесплатный запрос) и
 * аккаунт Serper (не расходует поисковые запросы).
 *
 * Секреты наружу не отдаются: только булевы значения и латентность.
 */

import { loadConfig } from "../lib/config.js";
import { checkGemini } from "../lib/gemini.js";
import { checkSerperAccount } from "../lib/serper.js";

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function isDeep(req) {
  if (req.query?.deep === "1" || req.query?.deep === "true") return true;
  try {
    return new URL(req.url || "/", "http://localhost").searchParams.get("deep") === "1";
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  const cfg = loadConfig();
  const started = Date.now();

  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJson(res, 405, { ok: false, error: "method_not_allowed" });
  }

  const payload = {
    ok: true,
    service: "Alisa Smart Ultra",
    version: cfg.version,
    timestamp: new Date().toISOString(),
    region: process.env.VERCEL_REGION || "local",
    uptimeMs: Math.round(process.uptime() * 1000),
    model: cfg.model,
    thinkingLevel: cfg.thinkingLevel || "default",
    webhook: {
      path: cfg.webhookPath,
      method: "POST",
      protocol: "Yandex Dialogs 1.0"
    },
    integrations: {
      gemini: { configured: Boolean(cfg.geminiApiKey) },
      serper: { configured: Boolean(cfg.serperApiKey) },
      alice: { protocol: "1.0", timeoutSec: 4.5, textLimit: 1024 }
    },
    checks: {
      gemini: { status: "skipped", ok: null, latencyMs: 0 },
      serper: { status: "skipped", ok: null, latencyMs: 0 }
    }
  };

  if (isDeep(req)) {
    const geminiStarted = Date.now();
    const gemini = await checkGemini(cfg.geminiApiKey);
    const serperStarted = Date.now();
    const serper = await checkSerperAccount(cfg.serperApiKey);

    payload.checks.gemini = {
      status: gemini.ok ? "ok" : "error",
      ok: gemini.ok,
      error: gemini.error || null,
      latencyMs: Date.now() - geminiStarted
    };
    payload.checks.serper = {
      status: serper.ok ? "ok" : "error",
      ok: serper.ok,
      error: serper.error || null,
      latencyMs: Date.now() - serperStarted
    };
    payload.ok = Boolean(gemini.ok && serper.ok);
  }

  payload.responseTimeMs = Date.now() - started;
  return sendJson(res, 200, payload);
}
