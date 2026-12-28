/**
 * Проверка webhook за пределами Vercel.
 *
 *   node scripts/check-webhook.js
 *   node scripts/check-webhook.js https://alisa-smart-ultra.vercel.app
 *   WEBHOOK_URL=https://... node scripts/check-webhook.js
 *
 * Отправляет реальный запрос в формате Яндекс Диалогов и печатает ответ.
 */

const DEFAULT_URL = "https://alisa-smart-ultra.vercel.app/api/alice";

const target = process.argv[2] || process.env.WEBHOOK_URL || DEFAULT_URL;

let url;
if (/^https?:\/\//i.test(target)) {
  const parsed = new URL(target);
  if (!parsed.pathname || parsed.pathname === "/") parsed.pathname = "/api/alice";
  url = parsed.toString();
} else {
  url = `https://${target.replace(/^\/+/, "").replace(/\/+$/, "")}/api/alice`;
}

const payload = {
  meta: {
    locale: "ru-RU",
    timezone: "Europe/Moscow",
    interfaces: { screen: {}, audio_player: {} }
  },
  request: {
    command: "проверка связи",
    original_utterance: "Проверка связи",
    type: "SimpleUtterance",
    markup: { dangerous_context: false },
    payload: {}
  },
  session: {
    message_id: 0,
    session_id: `check-${Date.now()}`,
    skill_id: "webhook-check",
    user_id: "check-user",
    application: { application_id: "check-application" },
    new: true
  },
  version: "1.0"
};

const started = Date.now();
try {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const elapsed = Date.now() - started;
  const text = await response.text();

  console.log(`URL:      ${url}`);
  console.log(`HTTP:     ${response.status} ${response.statusText}`);
  console.log(`Время:    ${elapsed} мс`);
  console.log("Ответ:");
  try {
    console.log(JSON.stringify(JSON.parse(text), null, 2));
  } catch {
    console.log(text.slice(0, 1000));
  }
  process.exit(response.ok ? 0 : 1);
} catch (error) {
  console.error("Ошибка запроса:", error?.message || error);
  process.exit(1);
}
