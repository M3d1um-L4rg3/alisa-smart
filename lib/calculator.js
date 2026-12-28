/**
 * Быстрый локальный калькулятор для простых арифметических вопросов.
 *
 * Зачем: «сколько будет 2 + 2» не должен тратить вызов Gemini и рисковать
 * не уложиться в 4,5 секунды. Здесь — безопасный парсер без eval(),
 * понимающий русские слова («двенадцать умножить на пятнадцать»).
 *
 * Если выражение не распознано, возвращается null и вопрос уходит в Gemini.
 */

const ONES = {
  ноль: 0,
  один: 1,
  одна: 1,
  два: 2,
  две: 2,
  три: 3,
  четыре: 4,
  пять: 5,
  шесть: 6,
  семь: 7,
  восемь: 8,
  девять: 9,
  десять: 10,
  одиннадцать: 11,
  двенадцать: 12,
  тринадцать: 13,
  четырнадцать: 14,
  пятнадцать: 15,
  шестнадцать: 16,
  семнадцать: 17,
  восемнадцать: 18,
  девятнадцать: 19
};

const TENS = {
  двадцать: 20,
  тридцать: 30,
  сорок: 40,
  пятьдесят: 50,
  шестьдесят: 60,
  семьдесят: 70,
  восемьдесят: 80,
  девяносто: 90
};

const HUNDREDS = {
  сто: 100,
  двести: 200,
  триста: 300,
  четыреста: 400,
  пятьсот: 500,
  шестьсот: 600,
  семьсот: 700,
  восемьсот: 800,
  девятьсот: 900
};

const SCALES = {
  тысяча: 1000,
  тысячи: 1000,
  тысяч: 1000,
  миллион: 1000000,
  миллиона: 1000000,
  миллионов: 1000000,
  миллиард: 1000000000,
  миллиарда: 1000000000,
  миллиардов: 1000000000
};

const NUMBER_WORDS = { ...ONES, ...TENS, ...HUNDREDS, ...SCALES };

const SAFE_EXPRESSION = /^[0-9+\-*/().,\s]+$/;

class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }

  peek() {
    return this.tokens[this.pos];
  }

  next() {
    return this.tokens[this.pos++];
  }

  parseExpression() {
    let value = this.parseTerm();
    while (this.peek() === "+" || this.peek() === "-") {
      const operator = this.next();
      const right = this.parseTerm();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }

  parseTerm() {
    let value = this.parseFactor();
    while (this.peek() === "*" || this.peek() === "/") {
      const operator = this.next();
      const right = this.parseFactor();
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  }

  parseFactor() {
    const token = this.peek();
    if (token === "+") {
      this.next();
      return this.parseFactor();
    }
    if (token === "-") {
      this.next();
      return -this.parseFactor();
    }
    if (token === "(") {
      this.next();
      const value = this.parseExpression();
      if (this.next() !== ")") throw new Error("expected )");
      return value;
    }
    if (token === undefined) throw new Error("unexpected end");
    const number = Number(this.next());
    if (!Number.isFinite(number)) throw new Error("bad number");
    return number;
  }
}

function parseNumberWords(words) {
  let total = 0;
  let current = 0;

  for (const word of words) {
    const value = NUMBER_WORDS[word];
    if (value === undefined) return null;
    if (value >= 1000) {
      total += (current || 1) * value;
      current = 0;
    } else {
      current += value;
    }
  }
  return total + current;
}

function replaceNumberWords(text) {
  const tokens =
    text.match(/[а-яё]+|[0-9]+(?:\.[0-9]+)?|[+\-*/().]+|[^\sа-яё0-9]+/gi) || [];
  const output = [];
  let buffer = [];

  const flush = () => {
    if (!buffer.length) return;
    const value = parseNumberWords(buffer);
    if (value === null) {
      output.push(buffer.join(" "));
    } else {
      output.push(String(value));
    }
    buffer = [];
  };

  for (const token of tokens) {
    if (/^[а-яё]+$/i.test(token) && NUMBER_WORDS[token.toLowerCase()] !== undefined) {
      buffer.push(token.toLowerCase());
      continue;
    }
    flush();
    output.push(token);
  }
  flush();
  return output.join(" ");
}

export function formatNumber(value) {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Math.round(value * 1e10) / 1e10;
  return rounded.toLocaleString("ru-RU", { maximumFractionDigits: 10 });
}

/**
 * @param {string} command
 * @returns {{expression: string, value: number, formatted: string} | null}
 */
export function tryCalculate(command) {
  let text = String(command || "")
    .toLowerCase()
    .replace(/,/g, ".")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/умножить на/g, " * ")
    .replace(/разделить на/g, " / ")
    .replace(/делить на/g, " / ")
    .replace(/плюс/g, " + ")
    .replace(/минус/g, " - ")
    .replace(/сколько будет/g, " ")
    .replace(/чему равно/g, " ")
    .replace(/равно/g, " ")
    .replace(/[?!.]+$/g, " ");

  text = replaceNumberWords(text).replace(/\s+/g, " ").trim();
  text = text.replace(/[()]/g, (match) => ` ${match} `).replace(/\s+/g, " ").trim();

  if (!text || !SAFE_EXPRESSION.test(text)) return null;
  if (!/[0-9]/.test(text) || !/[+\-*/]/.test(text)) return null;

  const tokens = text.match(/[0-9]+(?:\.[0-9]+)?|[+\-*/()]/g);
  if (!tokens || !tokens.length) return null;

  try {
    const parser = new Parser(tokens);
    const value = parser.parseExpression();
    if (parser.pos !== tokens.length) return null;
    if (!Number.isFinite(value)) return null;

    return {
      expression: text.replace(/\s+/g, " ").trim(),
      value,
      formatted: formatNumber(value)
    };
  } catch {
    return null;
  }
}

export default tryCalculate;
