/**
 * Сборка ответа по официальному протоколу Яндекс Диалогов.
 * Лимиты: text/tts — 1024 символа, заголовок кнопки — 64 символа,
 * session_state/user_state_update/application_state — по 1 КБ.
 */

export const ALICE_PROTOCOL_VERSION = "1.0";
export const ALICE_TEXT_LIMIT = 1024;

function limit(text) {
  return String(text ?? "").slice(0, ALICE_TEXT_LIMIT);
}

function normalizeButtons(buttons = []) {
  if (!Array.isArray(buttons)) return [];
  return buttons
    .filter((button) => button && (button.title || button.url))
    .slice(0, 10)
    .map((button) => {
      const result = { title: String(button.title || "").slice(0, 64) };
      if (button.url) result.url = String(button.url).slice(0, 1024);
      if (button.payload !== undefined) result.payload = button.payload;
      if (button.hide) result.hide = true;
      return result;
    });
}

/**
 * @param {object} params
 * @param {string} params.text
 * @param {string} [params.tts]
 * @param {boolean} [params.endSession]
 * @param {Array<object>} [params.buttons]
 * @param {object} [params.sessionState]
 * @param {object} [params.userStateUpdate]
 * @param {object} [params.applicationState]
 */
export function buildAliceResponse({
  text = "",
  tts,
  endSession = false,
  buttons = [],
  sessionState,
  userStateUpdate,
  applicationState
}) {
  const response = {
    text: limit(text),
    tts: limit(tts || text),
    end_session: Boolean(endSession)
  };

  const normalizedButtons = normalizeButtons(buttons);
  if (normalizedButtons.length) response.buttons = normalizedButtons;

  const payload = {
    response,
    version: ALICE_PROTOCOL_VERSION
  };

  if (sessionState !== undefined) payload.session_state = sessionState;
  if (userStateUpdate !== undefined) payload.user_state_update = userStateUpdate;
  if (applicationState !== undefined) payload.application_state = applicationState;

  return payload;
}

export function makeButton(title, extra = {}) {
  return { title, ...extra };
}

export default buildAliceResponse;
