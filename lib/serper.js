/**
 * Интеграция с Serper API — поиск в Google.
 * Документация: https://serper.dev/
 *
 * ВАЖНО: содержимое результатов поиска — недоверенные данные.
 * Оно передаётся модели только как справочный материал и никогда не
 * исполняется.
 */

import { fetchJson } from "./http.js";

const SEARCH_ENDPOINT = "https://google.serper.dev/search";
const ACCOUNT_ENDPOINT = "https://google.serper.dev/account";

function asString(value) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function domainOf(link) {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * Выполняет поиск.
 * @param {string} query
 * @param {{apiKey: string, timeoutMs?: number, gl?: string, hl?: string, num?: number}} options
 */
export async function searchWeb(query, options = {}) {
  const { apiKey, timeoutMs = 1100, gl = "ru", hl = "ru", num = 6 } = options;
  if (!apiKey) throw new Error("SERPER_API_KEY не задан");
  if (!query || !query.trim()) throw new Error("Пустой поисковый запрос");

  return fetchJson(SEARCH_ENDPOINT, {
    method: "POST",
    headers: {
      "X-API-KEY": apiKey,
      "Content-Type": "application/json"
    },
    body: {
      q: query.slice(0, 300),
      gl,
      hl,
      num,
      page: 1,
      autocorrect: true
    },
    timeoutMs,
    label: "Serper"
  });
}

/** Проверка ключа Serper без расхода поисковых запросов. */
export async function checkSerperAccount(apiKey, { timeoutMs = 2500 } = {}) {
  if (!apiKey) return { ok: false, configured: false, error: "key_missing" };
  try {
    const data = await fetchJson(ACCOUNT_ENDPOINT, {
      method: "GET",
      headers: { "X-API-KEY": apiKey },
      timeoutMs,
      label: "Serper account"
    });
    return { ok: true, configured: true, credits: data?.credits ?? null };
  } catch (error) {
    return {
      ok: false,
      configured: true,
      error: error?.code || "error",
      status: error?.status || 0
    };
  }
}

export function getAnswerBox(data) {
  const box = data?.answerBox;
  if (!box) return "";
  if (typeof box === "string") return asString(box);
  return asString(box.answer) || asString(box.snippet) || asString(box.title);
}

export function getKnowledgeGraph(data) {
  const graph = data?.knowledgeGraph;
  if (!graph || typeof graph !== "object") return "";
  const title = asString(graph.title);
  const description = asString(graph.description);
  return [title, description].filter(Boolean).join(" — ");
}

export function getOrganic(data, { maxItems = 5, maxSnippetLength = 300 } = {}) {
  const list = Array.isArray(data?.organic) ? data.organic : [];
  return list
    .slice(0, maxItems)
    .map((item, index) => ({
      position: index + 1,
      title: asString(item?.title),
      snippet: asString(item?.snippet).slice(0, maxSnippetLength),
      source: asString(item?.source) || domainOf(item?.link)
    }))
    .filter((item) => item.title || item.snippet);
}

/**
 * Собирает компактный блок для передачи в Gemini.
 * Ограничение по символам экономит токены и укладывается в таймаут.
 */
export function formatSearchContext(data, { maxItems = 5, maxChars = 1800 } = {}) {
  const parts = [];

  const answer = getAnswerBox(data);
  if (answer) parts.push(`Краткий ответ: ${answer}`);

  const knowledge = getKnowledgeGraph(data);
  if (knowledge) parts.push(`Справка: ${knowledge}`);

  const items = getOrganic(data, { maxItems });
  if (items.length) {
    const lines = items.map(
      (item) =>
        `${item.position}. ${item.title}${item.source ? ` (${item.source})` : ""}: ${item.snippet}`
    );
    parts.push(`Результаты:\n${lines.join("\n")}`);
  }

  if (!parts.length) return "";
  return parts.join("\n").slice(0, maxChars);
}

/**
 * Резервный ответ, если Gemini не успел. Формируется только из данных поиска,
 * без выдумывания.
 */
export function answerFromSearch(data) {
  const answer = getAnswerBox(data);
  if (answer) return answer;
  const knowledge = getKnowledgeGraph(data);
  if (knowledge) return knowledge;
  const items = getOrganic(data, { maxItems: 1, maxSnippetLength: 400 });
  if (items[0]?.snippet) return items[0].snippet;
  return "";
}

export default searchWeb;
