/**
 * Типизированные ошибки приложения.
 * userMessage — что услышит пользователь, если ошибка дойдёт до webhook.
 */

export class AppError extends Error {
  constructor(message, { code = "APP_ERROR", status = 0, userMessage = "", data = null } = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.userMessage = userMessage;
    this.data = data;
  }
}

export class TimeoutError extends AppError {
  constructor(message = "Превышено время ожидания") {
    super(message, {
      code: "TIMEOUT",
      userMessage:
        "Я не успеваю подумать за отведённые Алисе секунды. Попробуйте задать вопрос короче или повторить чуть позже."
    });
  }
}

export class SafetyError extends AppError {
  constructor(message = "Ответ заблокирован фильтром безопасности") {
    super(message, {
      code: "SAFETY",
      userMessage: "Я не могу ответить на этот вопрос. Давайте поговорим о чём-то другом?"
    });
  }
}

export class QuotaError extends AppError {
  constructor(message = "Исчерпана квота сервиса") {
    super(message, {
      code: "QUOTA",
      status: 429,
      userMessage: "Сервис сейчас перегружен. Подождите минуту и попробуйте снова."
    });
  }
}

export class ConfigError extends AppError {
  constructor(message = "Сервис не настроен") {
    super(message, {
      code: "CONFIG",
      userMessage:
        "Извините, нейросеть пока не подключена. Попросите владельца добавить ключ Gemini в настройках проекта."
    });
  }
}

/** Классифицирует HTTP-статус внешнего API в понятную ошибку. */
export function statusToError(status, message = "", label = "Внешний сервис") {
  if (status === 429) return new QuotaError(`${label}: 429 ${message}`.trim());
  if (status === 401 || status === 403) {
    return new AppError(`${label}: ${status} ${message}`.trim(), {
      code: "AUTH",
      status,
      userMessage:
        "Похоже, ключ одного из сервисов не действует. Попросите владельца проверить настройки."
    });
  }
  if (status === 404) {
    return new AppError(`${label}: 404 ${message}`.trim(), {
      code: "NOT_FOUND",
      status,
      userMessage: "Сервис временно недоступен. Попробуйте позже."
    });
  }
  return new AppError(`${label}: ${status} ${message}`.trim(), {
    code: "HTTP_ERROR",
    status,
    userMessage: "У одного из сервисов сейчас проблемы. Попробуйте повторить запрос через минуту."
  });
}
