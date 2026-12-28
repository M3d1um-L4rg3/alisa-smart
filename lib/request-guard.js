/**
 * Валидация входящих запросов и санитизация текста.
 */

import crypto from "node:crypto";

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function validateAliceRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "invalid_json" };
  }
  if (!body.session || typeof body.session !== "object") {
    return { ok: false, error: "missing_session" };
  }
  if (!body.request || typeof body.request !== "object") {
    return { ok: false, error: "missing_request" };
  }
  return {
    ok: true,
    session: body.session,
    request: body.request,
    state: body.state && typeof body.state === "object" ? body.state : {},
    meta: body.meta && typeof body.meta === "object" ? body.meta : {},
    version: body.version
  };
}

export function sanitizeCommand(value, maxLength = 1000) {
  if (typeof value !== "string") return "";
  return value
    .replace(CONTROL_CHARS, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function extractCommand(request, maxLength = 1000) {
  const fromPayload = request?.payload?.q;
  if (typeof fromPayload === "string" && fromPayload.trim()) {
    return sanitizeCommand(fromPayload, maxLength);
  }
  const original = request?.original_utterance;
  const normalized = request?.command;
  return sanitizeCommand(
    typeof original === "string" && original.trim() ? original : normalized,
    maxLength
  );
}

export function hashKey(value) {
  return crypto
    .createHash("sha256")
    .update(String(value || "anonymous"))
    .digest("hex")
    .slice(0, 24);
}

export function getRateLimitKey(session, fallback = "anonymous") {
  const identifier =
    session?.user?.user_id ||
    session?.application?.application_id ||
    session?.session_id ||
    fallback;
  return hashKey(identifier);
}

export default {
  validateAliceRequest,
  sanitizeCommand,
  extractCommand,
  hashKey,
  getRateLimitKey
};
