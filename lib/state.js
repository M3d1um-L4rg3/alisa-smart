/**
 * Состояние диалога в протоколе Яндекс Диалогов.
 *
 * session_state ограничен 1 КБ, поэтому история хранится компактно:
 * { v: 1, h: [["u", "текст"], ["a", "ответ"]], p: 0|1 }
 * где p — флаг «ожидаем текст для запоминания».
 */

const ROLE_USER = new Set(["u", "user"]);
const ROLE_MODEL = new Set(["a", "model", "assistant"]);

function truncate(value, maxLength) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function normalizeRole(role) {
  if (ROLE_USER.has(role)) return "u";
  if (ROLE_MODEL.has(role)) return "a";
  return null;
}

export function normalizeHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  const result = [];
  for (const entry of rawHistory) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const role = normalizeRole(entry[0]);
    const text = truncate(entry[1], 700);
    if (!role || !text) continue;
    result.push([role, text]);
  }

  // Беседа должна начинаться с реплики пользователя.
  while (result.length && result[0][0] === "a") result.shift();

  // Убираем подряд идущие реплики одной роли.
  const normalized = [];
  for (const [role, text] of result) {
    const previous = normalized[normalized.length - 1];
    if (previous && previous[0] === role) {
      previous[1] = `${previous[1]} ${text}`.slice(0, 700);
    } else {
      normalized.push([role, text]);
    }
  }
  return normalized;
}

export function normalizeSessionState(raw) {
  if (!raw || typeof raw !== "object") {
    return { v: 1, h: [], p: 0 };
  }
  return {
    v: 1,
    h: normalizeHistory(raw.h),
    p: raw.p ? 1 : 0
  };
}

export function createSessionState() {
  return { v: 1, h: [], p: 0 };
}

export function fitState(state, maxBytes = 900) {
  const next = {
    v: 1,
    h: Array.isArray(state?.h) ? state.h.map((entry) => [entry[0], entry[1]]) : [],
    p: state?.p ? 1 : 0
  };

  let size = Buffer.byteLength(JSON.stringify(next), "utf8");
  while (size > maxBytes && next.h.length) {
    next.h.shift();
    size = Buffer.byteLength(JSON.stringify(next), "utf8");
  }
  if (size > maxBytes) {
    next.h = [];
  }
  return next;
}

export function appendHistory(state, userText, assistantText, { maxPairs = 6 } = {}) {
  const history = normalizeHistory(state?.h);
  const user = truncate(userText, 500);
  const assistant = truncate(assistantText, 700);

  if (user) history.push(["u", user]);
  if (assistant) history.push(["a", assistant]);

  const maxEntries = Math.max(2, maxPairs * 2);
  const trimmed = history.slice(-maxEntries);
  return fitState({ v: 1, h: trimmed, p: state?.p ? 1 : 0 });
}

export function historyForModel(state, { maxPairs = 6 } = {}) {
  const history = normalizeHistory(state?.h);
  const maxEntries = Math.max(2, maxPairs * 2);
  return history.slice(-maxEntries);
}

export function setPendingMemory(state, pending) {
  return fitState({ v: 1, h: normalizeHistory(state?.h), p: pending ? 1 : 0 });
}

export default {
  normalizeSessionState,
  createSessionState,
  fitState,
  appendHistory,
  historyForModel,
  setPendingMemory
};
