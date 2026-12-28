/**
 * Управляемая долговременная память.
 *
 * Хранение — официальные механизмы Яндекс Диалогов:
 * - user_state_update — для авторизованного пользователя (общая память между
 *   устройствами);
 * - application_state — для экземпляра приложения/устройства, если
 *   пользователь не авторизован;
 * - session_state — контекст текущего разговора.
 *
 * Сохраняется только то, что пользователь явно попросил запомнить.
 */

const CLEAR_PATTERN =
  /(?:очисти|очисть|сотри|сбрось|удали)\s+(?:всю\s+)?память|забудь\s+(?:все|всё)(?:\s+что\s+ты\s+помнишь)?|удали\s+(?:все|всё)\s+(?:заметки|записи|память)|очисти\s+(?:все|всё)/i;

const LIST_PATTERN =
  /что\s+(?:ты\s+)?(?:помнишь|запомнил|запомнила)|что\s+запомнил(?:а)?|какие\s+(?:у\s+тебя\s+)?(?:заметки|записи)|мои\s+заметки|покажи\s+память|покажи,\s*что\s+ты\s+помнишь/i;

export function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function readMemory(state) {
  const userNotes = Array.isArray(state?.user?.notes) ? state.user.notes : [];
  const applicationNotes = Array.isArray(state?.application?.notes)
    ? state.application.notes
    : [];

  // Объединяем оба хранилища и убираем дубли: пользовательская память общая
  // для устройств, память приложения — локальная для конкретного экземпляра.
  const seen = new Set();
  const notes = [];
  for (const note of [...userNotes, ...applicationNotes]) {
    if (typeof note !== "string") continue;
    const clean = note.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    notes.push(clean);
  }

  const source = userNotes.length ? "user" : applicationNotes.length ? "application" : "none";
  return { notes, source };
}

export function parseMemoryIntent(command) {
  const text = normalizeText(command);
  if (!text) return { type: "none", value: "" };

  if (CLEAR_PATTERN.test(text)) return { type: "clear", value: "" };
  if (LIST_PATTERN.test(text)) return { type: "list", value: "" };

  if (/^запомни(?:ть)?(?=\s|$)|^запиши\s+(?:это|в\s+память)(?=\s|$)/i.test(text)) {
    let value = text
      .replace(/^запомни(?:ть)?\s*/i, "")
      .replace(/^запиши\s+(?:это|в\s+память)\s*/i, "")
      .replace(/^(?:что|это|это[:,]|что[:,])\s*/i, "")
      .replace(/^[:,]\s*/, "")
      .trim();
    return { type: "save", value };
  }

  if (/^забудь(?:те)?(?=\s|$)|^удали\s+(?:заметку|запись)(?=\s|$)/i.test(text)) {
    let value = text
      .replace(/^забудь(?:те)?\s*/i, "")
      .replace(/^удали\s+(?:заметку|запись)\s*/i, "")
      .replace(/^(?:это|про\s+это|из\s+памяти)\s*/i, "")
      .trim();
    return { type: "forget", value };
  }

  return { type: "none", value: "" };
}

export function addNote(notes, text, { maxNotes = 6, maxLength = 160 } = {}) {
  const clean = String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
  if (!clean) return { notes: [...notes], saved: null };

  const withoutDuplicate = notes.filter((note) => note !== clean);
  const next = [...withoutDuplicate, clean].slice(-maxNotes);
  return { notes: next, saved: clean };
}

export function removeNote(notes, value) {
  if (!Array.isArray(notes) || !notes.length) return { notes: [], removed: null };

  if (!value) {
    const next = notes.slice(0, -1);
    return { notes: next, removed: notes[notes.length - 1] };
  }

  const needle = normalizeText(value);
  const index = notes.findIndex((note) => {
    const haystack = normalizeText(note);
    if (!needle || !haystack) return false;
    return haystack.includes(needle) || (needle.length >= 5 && needle.includes(haystack));
  });

  if (index === -1) return { notes: [...notes], removed: null };
  const next = [...notes];
  const [removed] = next.splice(index, 1);
  return { notes: next, removed };
}

export function renderNotes(notes) {
  if (!Array.isArray(notes) || !notes.length) {
    return "Пока в моей памяти пусто. Скажите «запомни», и я сохраню то, что важно.";
  }
  const list = notes.map((note, index) => `${index + 1}) ${note}`).join("; ");
  return `Вот что я помню: ${list}.`;
}

/**
 * Сериализует заметки с учётом лимита Яндекс Диалогов в 1 КБ.
 * Если заметки не помещаются, отбрасываем самые старые — пользовательские
 * данные важнее формальной полноты списка.
 */
export function memoryState(notes, { maxBytes = 880 } = {}) {
  let list = Array.isArray(notes)
    ? notes.filter((note) => typeof note === "string" && note.trim())
    : [];

  const build = () => ({ v: 1, notes: list });
  while (list.length && Buffer.byteLength(JSON.stringify(build()), "utf8") > maxBytes) {
    list.shift();
  }
  return build();
}

export default {
  readMemory,
  parseMemoryIntent,
  addNote,
  removeNote,
  renderNotes,
  memoryState
};
