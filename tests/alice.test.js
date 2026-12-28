/**
 * Автоматические тесты webhook и ключевых модулей.
 * Сеть не используется: globalThis.fetch подменяется моками.
 */

import test from "node:test";
import assert from "node:assert/strict";

process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.SERPER_API_KEY = "test-serper-key";
process.env.GEMINI_MODEL = "gemini-3.8-flash";
process.env.RATE_LIMIT_PER_MINUTE = "1000";

const { default: handler } = await import("../api/alice.js");
const { default: healthHandler } = await import("../api/health.js");
const { resetRateLimiter } = await import("../lib/rate-limit.js");
const { shouldSearch, buildSearchQuery } = await import("../lib/search-intent.js");
const { cleanForVoice } = await import("../lib/tts.js");
const { fitState, appendHistory } = await import("../lib/state.js");
const { parseMemoryIntent, addNote, removeNote, renderNotes } = await import("../lib/memory.js");
const { buildAliceResponse } = await import("../lib/alice-protocol.js");

const calls = [];

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  };
}

function defaultGeminiResponse(text = "Ответ ассистента") {
  return {
    candidates: [
      {
        content: { parts: [{ text }] },
        finishReason: "STOP"
      }
    ],
    usageMetadata: { totalTokenCount: 42 }
  };
}

function defaultSerperResponse() {
  return {
    organic: [
      {
        title: "Свежая новость",
        link: "https://example.com/news",
        snippet: "Это свежая новость для теста.",
        source: "example.com"
      }
    ],
    answerBox: { answer: "Короткий ответ из поиска" }
  };
}

function installFetch(handler) {
  calls.length = 0;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return handler(String(url), options);
  };
}

function makeReq({
  isNew = false,
  command = "",
  state = {},
  payload = {},
  session = {},
  body = undefined,
  method = "POST"
} = {}) {
  const requestBody =
    body !== undefined
      ? body
      : {
          meta: { locale: "ru-RU", timezone: "Europe/Moscow" },
          request: {
            type: "SimpleUtterance",
            command: String(command).toLowerCase(),
            original_utterance: command,
            markup: { dangerous_context: false },
            payload
          },
          session: {
            new: isNew,
            session_id: "session-1",
            message_id: 0,
            skill_id: "test-skill",
            user_id: "user-1",
            user: { user_id: "user-1" },
            application: { application_id: "application-1" },
            ...session
          },
          state,
          version: "1.0"
        };

  return { method, body: requestBody, headers: {}, query: {} };
}

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    payload: null,
    raw: "",
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body) {
      this.raw = body || "";
      try {
        this.payload = JSON.parse(this.raw);
      } catch {
        this.payload = null;
      }
    }
  };
}

async function callHandler(options) {
  const req = makeReq(options);
  const res = makeRes();
  await handler(req, res);
  return { status: res.statusCode, payload: res.payload };
}

test.beforeEach(() => {
  resetRateLimiter();
  delete process.env.GEMINI_TIMEOUT_MS;
  delete process.env.ALICE_BUDGET_MS;
  delete process.env.ALICE_SKILL_ID;
  installFetch(async (url) => {
    if (url.includes("serper.dev")) return jsonResponse(defaultSerperResponse());
    if (url.includes("generativelanguage.googleapis.com")) {
      return jsonResponse(defaultGeminiResponse());
    }
    return jsonResponse({ error: "not found" }, 404);
  });
});

// ---------------------------------------------------------------------------
// Базовый протокол
// ---------------------------------------------------------------------------

test("GET возвращает служебную информацию о webhook", async () => {
  const { status, payload } = await callHandler({ method: "GET" });
  assert.equal(status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.service, "Alisa Smart Ultra");
  assert.equal(payload.webhook, "POST /api/alice");
});

test("Некорректное тело запроса → 400", async () => {
  const { status, payload } = await callHandler({ body: { foo: "bar" } });
  assert.equal(status, 400);
  assert.equal(payload.ok, false);
});

test("Новая сессия: приветствие и корректная структура ответа", async () => {
  const { status, payload } = await callHandler({ isNew: true, command: "привет" });

  assert.equal(status, 200);
  assert.equal(payload.version, "1.0");
  assert.equal(payload.response.end_session, false);
  assert.match(payload.response.text, /Alisa Smart Ultra/i);
  assert.ok(payload.response.tts.length > 0);
  assert.equal(payload.session_state.v, 1);
  assert.ok(Array.isArray(payload.session_state.h));
  assert.ok(Array.isArray(payload.response.buttons));
});

test("Пустой запрос: ассистент просит повторить", async () => {
  const { payload } = await callHandler({ command: "" });
  assert.equal(payload.response.end_session, false);
  assert.match(payload.response.text, /не расслышала/i);
});

test("Команда «выход» завершает сессию", async () => {
  const { payload } = await callHandler({ command: "выход" });
  assert.equal(payload.response.end_session, true);
  assert.match(payload.response.text, /до свидания/i);
});

test("Команда «пока» завершает сессию", async () => {
  const { payload } = await callHandler({ command: "пока" });
  assert.equal(payload.response.end_session, true);
});

// ---------------------------------------------------------------------------
// Память
// ---------------------------------------------------------------------------

test("«Запомни» сохраняет заметку и возвращает state обновления", async () => {
  const { payload } = await callHandler({ command: "Запомни, что я люблю чай" });

  assert.match(payload.response.text, /Запомнила/i);
  assert.deepEqual(payload.application_state.notes, ["я люблю чай"]);
  assert.deepEqual(payload.user_state_update.notes, ["я люблю чай"]);
  assert.equal(payload.session_state.p, 0);
});

test("«Запомни это» без текста уточняет, что сохранить", async () => {
  const { payload } = await callHandler({ command: "запомни это" });
  assert.match(payload.response.text, /Что именно запомнить/i);
  assert.equal(payload.session_state.p, 1);
});

test("После уточнения следующая реплика сохраняется в память", async () => {
  const state = { session: { v: 1, h: [], p: 1 } };
  const { payload } = await callHandler({ command: "моя машина синяя", state });

  assert.match(payload.response.text, /Запомнила/i);
  assert.equal(payload.session_state.p, 0);
  assert.deepEqual(payload.application_state.notes, ["моя машина синяя"]);
});

test("«Что ты помнишь?» показывает сохранённые заметки", async () => {
  const state = { application: { v: 1, notes: ["я люблю чай"] } };
  const { payload } = await callHandler({ command: "Что ты помнишь?", state });

  assert.match(payload.response.text, /я люблю чай/i);
  assert.equal(payload.response.end_session, false);
});

test("«Забудь» удаляет подходящую заметку", async () => {
  const state = { application: { v: 1, notes: ["я люблю чай", "мне тридцать лет"] } };
  const { payload } = await callHandler({ command: "Забудь, что я люблю чай", state });

  assert.deepEqual(payload.application_state.notes, ["мне тридцать лет"]);
  assert.match(payload.response.text, /забыла/i);
});

test("«Забудь это» без текста удаляет последнюю заметку", async () => {
  const state = { application: { v: 1, notes: ["первая", "вторая"] } };
  const { payload } = await callHandler({ command: "забудь это", state });

  assert.deepEqual(payload.application_state.notes, ["первая"]);
});

test("«Очисти память» удаляет всё", async () => {
  const state = { application: { v: 1, notes: ["первая", "вторая"] } };
  const { payload } = await callHandler({ command: "очисти память", state });

  assert.deepEqual(payload.application_state.notes, []);
  assert.deepEqual(payload.user_state_update.notes, []);
  assert.match(payload.response.text, /очистила/i);
});

// ---------------------------------------------------------------------------
// Gemini и поиск
// ---------------------------------------------------------------------------

test("Обычный вопрос уходит в Gemini без поиска", async () => {
  const { payload } = await callHandler({ command: "Объясни, что такое фотосинтез" });

  assert.equal(payload.response.text, "Ответ ассистента");
  const serperCalls = calls.filter((c) => c.url.includes("serper.dev"));
  const geminiCalls = calls.filter((c) => c.url.includes("generativelanguage.googleapis.com"));
  assert.equal(serperCalls.length, 0);
  assert.equal(geminiCalls.length, 1);
  assert.match(geminiCalls[0].url, /gemini-3\.8-flash/);

  const body = geminiCalls[0].options.body ? JSON.parse(geminiCalls[0].options.body) : null;
  assert.ok(body);
  assert.ok(body.systemInstruction.parts[0].text.includes("Alisa Smart Ultra"));
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "low");
  assert.match(body.contents[body.contents.length - 1].parts[0].text, /фотосинтез/i);
});

test("Свежий запрос включает поиск Serper и помечает его как недоверенный", async () => {
  const { payload } = await callHandler({ command: "Найди свежие новости про космос" });

  const serperCalls = calls.filter((c) => c.url.includes("serper.dev"));
  const geminiCalls = calls.filter((c) => c.url.includes("generativelanguage.googleapis.com"));

  assert.equal(serperCalls.length, 1);
  assert.equal(payload.response.text, "Ответ ассистента");

  const serperBody = JSON.parse(serperCalls[0].options.body);
  assert.match(serperBody.q, /новости/i);
  assert.equal(serperBody.gl, "ru");

  const geminiBody = JSON.parse(geminiCalls[0].options.body);
  const userText = geminiBody.contents[geminiBody.contents.length - 1].parts[0].text;
  assert.match(userText, /недоверенные данные/i);
  assert.match(userText, /Свежая новость/);
});

test("Математика не запускает поиск", async () => {
  await callHandler({ command: "Сколько будет два плюс два?" });
  assert.equal(calls.filter((c) => c.url.includes("serper.dev")).length, 0);
});

test("Ошибка Serper 429 не ломает ответ Gemini", async () => {
  installFetch(async (url) => {
    if (url.includes("serper.dev")) return jsonResponse({ message: "rate limit" }, 429);
    return jsonResponse(defaultGeminiResponse("Ответ по памяти модели"));
  });

  const { status, payload } = await callHandler({ command: "Найди последние новости" });
  assert.equal(status, 200);
  assert.equal(payload.response.text, "Ответ по памяти модели");
});

test("Таймаут Gemini возвращает понятное голосовое сообщение", async () => {
  process.env.GEMINI_TIMEOUT_MS = "250";
  process.env.ALICE_BUDGET_MS = "1200";

  installFetch(async (url, options) => {
    if (url.includes("serper.dev")) return jsonResponse(defaultSerperResponse());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(jsonResponse(defaultGeminiResponse())), 5000);
      options.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });
  });

  const { status, payload } = await callHandler({ command: "Расскажи про чёрные дыры" });
  assert.equal(status, 200);
  assert.match(payload.response.text, /не успеваю|не удалось/i);
  assert.ok(payload.response.text.length <= 1024);
});

test("Блокировка безопасности Gemini обрабатывается вежливо", async () => {
  installFetch(async () =>
    jsonResponse({
      promptFeedback: { blockReason: "SAFETY" }
    })
  );

  const { payload } = await callHandler({ command: "расскажи что-то опасное" });
  assert.match(payload.response.text, /не могу ответить/i);
});

test("Длинный ответ обрезается до лимита Алисы", async () => {
  const longText = "Очень длинное предложение. ".repeat(200);
  installFetch(async (url) => {
    if (url.includes("serper.dev")) return jsonResponse(defaultSerperResponse());
    return jsonResponse(defaultGeminiResponse(longText));
  });

  const { payload } = await callHandler({ command: "расскажи подробно о фотосинтезе" });
  assert.ok(payload.response.text.length <= 1024);
  assert.ok(payload.response.tts.length <= 1024);
});

test("История диалога остаётся в пределах 1 КБ", async () => {
  const longAnswer = "Подробный ответ на вопрос. ".repeat(30);
  let state = {};

  for (let i = 0; i < 12; i += 1) {
    const result = await callHandler({
      command: `вопрос номер ${i}`,
      state
    });
    state = { session: result.payload.session_state };
  }

  const serialized = JSON.stringify(state.session);
  assert.ok(Buffer.byteLength(serialized, "utf8") <= 900);
});

test("Ответ всегда содержит version и обязательные поля", async () => {
  const { payload } = await callHandler({ command: "привет" });
  assert.equal(payload.version, "1.0");
  assert.equal(typeof payload.response.text, "string");
  assert.equal(typeof payload.response.tts, "string");
  assert.equal(typeof payload.response.end_session, "boolean");
});

// ---------------------------------------------------------------------------
// Ограничения и безопасность
// ---------------------------------------------------------------------------

test("Ограничение частоты запросов срабатывает", async () => {
  process.env.RATE_LIMIT_PER_MINUTE = "2";
  resetRateLimiter();

  const first = await callHandler({ command: "вопрос один" });
  const second = await callHandler({ command: "вопрос два" });
  const third = await callHandler({ command: "вопрос три" });

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 200);
  assert.match(third.payload.response.text, /Слишком много вопросов/i);
});

test("Чужой skill_id отклоняется, если задан ALICE_SKILL_ID", async () => {
  process.env.ALICE_SKILL_ID = "my-skill";
  const { status, payload } = await callHandler({
    command: "привет",
    session: { skill_id: "another-skill" }
  });
  assert.equal(status, 403);
  assert.equal(payload.error, "forbidden_skill");
});

test("Webhook принимает только POST и GET", async () => {
  const { status } = await callHandler({ method: "DELETE", command: "привет" });
  assert.equal(status, 405);
});

// ---------------------------------------------------------------------------
// Модули
// ---------------------------------------------------------------------------

test("shouldSearch корректно определяет необходимость поиска", () => {
  assert.equal(shouldSearch("Найди свежие новости про космос", { hasSearch: true }), true);
  assert.equal(shouldSearch("Какая погода в Москве?", { hasSearch: true }), true);
  assert.equal(shouldSearch("Курс доллара", { hasSearch: true }), true);
  assert.equal(shouldSearch("Сколько будет 2+2?", { hasSearch: true }), false);
  assert.equal(shouldSearch("Объясни, что такое фотосинтез", { hasSearch: true }), false);
  assert.equal(shouldSearch("Запомни, что я люблю чай", { hasSearch: true }), false);
  assert.equal(shouldSearch("Найди новости", { hasSearch: false }), false);
});

test("buildSearchQuery убирает команду поиска", () => {
  assert.equal(buildSearchQuery("Найди свежие новости про космос"), "свежие новости про космос");
  assert.equal(buildSearchQuery("Поищи, пожалуйста, курс доллара"), "курс доллара");
});

test("cleanForVoice убирает Markdown, ссылки и эмодзи", () => {
  const cleaned = cleanForVoice(
    "**Жирный** текст и [ссылка](https://example.com) 😀\n- пункт 1\n# Заголовок"
  );
  assert.equal(cleaned.includes("**"), false);
  assert.equal(cleaned.includes("http"), false);
  assert.equal(cleaned.includes("#"), false);
  assert.equal(cleaned.includes("😀"), false);
  assert.ok(cleaned.length > 0);
});

test("fitState ограничивает состояние 900 байтами", () => {
  const big = { v: 1, h: [["u", "очень длинная строка".repeat(20)]], p: 0 };
  const fitted = fitState(big, 900);
  assert.ok(Buffer.byteLength(JSON.stringify(fitted), "utf8") <= 900);
});

test("parseMemoryIntent распознаёт команды", () => {
  assert.equal(parseMemoryIntent("Запомни, что я люблю чай").type, "save");
  assert.equal(parseMemoryIntent("Запомни, что я люблю чай").value, "я люблю чай");
  assert.equal(parseMemoryIntent("Что ты помнишь?").type, "list");
  assert.equal(parseMemoryIntent("Забудь это").type, "forget");
  assert.equal(parseMemoryIntent("Очисти память").type, "clear");
  assert.equal(parseMemoryIntent("Привет").type, "none");
});

test("addNote/removeNote работают с границами", () => {
  const first = addNote([], "заметка", { maxNotes: 2, maxLength: 20 });
  const second = addNote(first.notes, "вторая заметка", { maxNotes: 2, maxLength: 20 });
  assert.deepEqual(second.notes, ["заметка", "вторая заметка"]);
  const third = addNote(second.notes, "третья заметка", { maxNotes: 2, maxLength: 20 });
  assert.deepEqual(third.notes, ["вторая заметка", "третья заметка"]);

  const removed = removeNote(third.notes, "вторая");
  assert.equal(removed.removed, "вторая заметка");
  assert.deepEqual(removed.notes, ["третья заметка"]);
});

test("renderNotes корректно формирует список", () => {
  assert.match(renderNotes([]), /пусто/i);
  assert.match(renderNotes(["первая", "вторая"]), /первая/);
  assert.match(renderNotes(["первая", "вторая"]), /вторая/);
});

test("buildAliceResponse соблюдает лимиты протокола", () => {
  const payload = buildAliceResponse({
    text: "а".repeat(2000),
    tts: "б".repeat(2000),
    endSession: true,
    sessionState: { v: 1, h: [], p: 0 }
  });
  assert.equal(payload.response.text.length, 1024);
  assert.equal(payload.response.tts.length, 1024);
  assert.equal(payload.response.end_session, true);
  assert.equal(payload.version, "1.0");
});

test("appendHistory чередует роли и обрезает историю", () => {
  let state = { v: 1, h: [], p: 0 };
  for (let i = 0; i < 20; i += 1) {
    state = appendHistory(state, `вопрос ${i}`, `ответ ${i}`, { maxPairs: 3 });
  }
  assert.equal(state.h.length, 6);
  assert.equal(state.h[0][0], "u");
  assert.equal(state.h[1][0], "a");
});

test("Health endpoint отвечает без сети", async () => {
  const res = makeRes();
  const req = { method: "GET", query: {}, url: "/api/health" };
  await healthHandler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.model, "gemini-3.8-flash");
  assert.equal(res.payload.integrations.gemini.configured, true);
  assert.equal(res.payload.integrations.serper.configured, true);
});

// ---------------------------------------------------------------------------
// Дополнительные проверки после рефакторинга
// ---------------------------------------------------------------------------

test("Завершение сессии срабатывает по нормализованной команде Яндекса", async () => {
  const body = {
    meta: { locale: "ru-RU", timezone: "Europe/Moscow" },
    request: {
      type: "SimpleUtterance",
      command: "пока",
      original_utterance: "Пока!",
      payload: {}
    },
    session: {
      new: false,
      session_id: "session-exit",
      message_id: 1,
      skill_id: "test-skill",
      user_id: "user-1",
      user: { user_id: "user-1" },
      application: { application_id: "application-1" }
    },
    state: { session: { v: 1, h: [], p: 0 } },
    version: "1.0"
  };

  const { payload } = await callHandler({ body });
  assert.equal(payload.response.end_session, true);
});

test("Знаки сравнения озвучиваются словами, а не ломают TTS", () => {
  const cleaned = cleanForVoice("Если x < 5 и y > 3, то x меньше");
  assert.match(cleaned, /меньше/);
  assert.equal(cleaned.includes("<"), false);
  assert.equal(cleaned.includes(">"), false);
});

test("Сообщение об ошибке не попадает в историю диалога", async () => {
  installFetch(async () =>
    jsonResponse({ promptFeedback: { blockReason: "SAFETY" } })
  );

  const { payload } = await callHandler({
    command: "опасный вопрос",
    state: { session: { v: 1, h: [["u", "старый вопрос"], ["a", "старый ответ"]], p: 0 } }
  });

  assert.equal(payload.session_state.h.length, 2);
  assert.equal(payload.session_state.h[0][1], "старый вопрос");
});

test("После уточнения память сохраняется и остаётся в истории", async () => {
  const state = { session: { v: 1, h: [], p: 1 } };
  const { payload } = await callHandler({ command: "моя машина синяя", state });

  assert.equal(payload.session_state.p, 0);
  assert.ok(payload.session_state.h.length >= 2);
  assert.equal(payload.application_state.notes[0], "моя машина синяя");
});

// ---------------------------------------------------------------------------
// Локальный калькулятор
// ---------------------------------------------------------------------------

const { tryCalculate } = await import("../lib/calculator.js");

test("Калькулятор решает простые выражения и русские слова", () => {
  assert.equal(tryCalculate("Сколько будет 2 + 2?")?.value, 4);
  assert.equal(tryCalculate("двенадцать умножить на пятнадцать")?.value, 180);
  assert.equal(tryCalculate("сто разделить на четыре")?.value, 25);
  assert.equal(tryCalculate("пять плюс два минус один")?.value, 6);
  assert.equal(tryCalculate("решение уравнения 2x+3=7"), null);
  assert.equal(tryCalculate("привет"), null);
});

test("Простая арифметика не вызывает Gemini", async () => {
  const { payload } = await callHandler({ command: "Сколько будет 2 + 2?" });
  assert.match(payload.response.text, /Получается 4/);
  assert.equal(calls.length, 0);
});

test("memoryState укладывается в лимит 1 КБ для долговременной памяти", async () => {
  const { memoryState } = await import("../lib/memory.js");
  const notes = Array.from({ length: 10 }, (_, i) => `очень длинная заметка номер ${i} `.repeat(4));
  const state = memoryState(notes);
  assert.ok(Buffer.byteLength(JSON.stringify(state), "utf8") <= 880);
  assert.ok(state.notes.length >= 1);
});
