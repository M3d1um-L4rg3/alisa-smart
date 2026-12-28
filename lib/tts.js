/**
 * Подготовка текста для голосового ответа Яндекс Алисы.
 *
 * Алиса не умеет озвучивать Markdown, HTML и ссылки, а лимит text/tts —
 * 1024 символа. Здесь текст очищается, чтобы звучал естественно.
 */

const EMOJI_PATTERN =
  /[\p{Extended_Pictographic}\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu;

export function cleanForVoice(input, { maxLength = 1000 } = {}) {
  let text = String(input ?? "");

  // Кодовые блоки голосом не читаем — оставляем короткую пометку.
  text = text.replace(/```[\s\S]*?```/g, " Код голосом нечитаем. ");
  text = text.replace(/`([^`]+)`/g, "$1");

  // Markdown-ссылки и голые URL.
  text = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/https?:\/\/\S+/gi, "");

  // Заголовки, цитаты, маркеры списков.
  text = text.replace(/^\s{0,3}#{1,6}\s*/gm, "");
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^\s*[-*•·]\s+/gm, "");
  text = text.replace(/^\s*\d+[.)]\s+/gm, "");

  // Жирный/курсив.
  text = text.replace(/(\*\*|__)(.*?)\1/g, "$2");
  text = text.replace(/(\*|_)(.*?)\1/g, "$2");

  // Таблицы и HTML/TTS-теги.
  text = text.replace(/\s*\|\s*/g, " ");
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, " ");

  // HTML-сущности.
  text = text
    .replace(/&lt;/gi, " < ")
    .replace(/&gt;/gi, " > ")
    .replace(/&amp;/gi, " и ")
    .replace(/&quot;/gi, '"');

  // Математические знаки голосом: «меньше», «больше».
  text = text
    .replace(/<=/g, " меньше или равно ")
    .replace(/>=/g, " больше или равно ")
    .replace(/</g, " меньше ")
    .replace(/>/g, " больше ");

  // Эмодзи и спецсимволы, которые ломают TTS.
  text = text.replace(EMOJI_PATTERN, "");
  text = text.replace(/[[\]{}]/g, "");

  // Управляющие символы.
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");

  // Пробелы и переносы.
  text = text.replace(/[ \t]+/g, " ");
  text = text.replace(/\s*\n\s*/g, " ");
  text = text.replace(/\s{2,}/g, " ").trim();

  if (text.length > maxLength) {
    const cut = text.slice(0, maxLength);
    const sentenceEnd = Math.max(
      cut.lastIndexOf("."),
      cut.lastIndexOf("!"),
      cut.lastIndexOf("?")
    );
    text = sentenceEnd > 200 ? `${cut.slice(0, sentenceEnd + 1).trim()}` : `${cut.trimEnd()}…`;
  }

  return text.trim();
}

export function toTts(text, { maxLength = 1000 } = {}) {
  return cleanForVoice(text, { maxLength });
}

export function truncateForAlice(text, maxLength = 1024) {
  return String(text ?? "").slice(0, maxLength);
}

export default cleanForVoice;
