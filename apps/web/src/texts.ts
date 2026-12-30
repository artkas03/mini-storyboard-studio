import {
  type ApprovalSkipReason,
  type BreakdownErrorCode,
  formatNumber,
  type Settings,
  type ValidationIssue,
} from "@storyboard/shared";
import type { ShotStatus } from "./board/shotState.ts";

const pluralRules = new Intl.PluralRules("uk");

function plural(n: number, one: string, few: string, many: string): string {
  const form = pluralRules.select(n);
  return `${n} ${form === "one" ? one : form === "few" ? few : many}`;
}

const words = (n: number) => plural(n, "слово", "слова", "слів");

const STATUS: Record<ShotStatus, string> = {
  idle: "Чекає",
  queued: "У черзі",
  generating: "Генерується",
  ready: "Оберіть дубль",
  approved: "Затверджено",
  error: "Помилка",
  fix: "Треба виправити",
};

const ISSUE: Record<ValidationIssue["code"], string> = {
  duration_out_of_range: "Хибна тривалість",
  unknown_character: "Невідомий персонаж",
  line_too_long: "Задовга репліка",
  text_changed: "Змінена репліка",
  text_out_of_order: "Репліка не на місці",
  text_missing: "Загублений текст",
  wrong_speaker: "Не той мовець",
  text_not_checked: "Не вдалося звірити репліки з текстом сцени",
};

const FAILURE_TITLE: Partial<Record<BreakdownErrorCode, string>> = {
  missing_key: "Немає ключа Gemini",
  invalid_key: "Gemini не прийняв ключ",
  unusable_answer: "AI не зміг скласти список шотів",
  blocked: "Gemini відмовився обробляти сцену",
};

/** Interface texts of the web app. Messages about scenes and shots come from the server. */
export const TEXTS = {
  appName: "Mini Storyboard Studio",
  close: "Закрити",
  loading: "Завантажуємо",
  tryAgain: "Спробувати ще раз",
  connectionLost: "Немає зв'язку",

  nav: {
    label: "Навігація",
    open: "Меню",
    expand: "Розгорнути меню",
    collapse: "Згорнути меню",
    newScene: "Нова сцена",
  },

  scenes: {
    title: "Сцени",
    listLabel: "Сцени за днями",
    loading: "Завантажуємо сцени",
    today: (date: string) => `Сьогодні, ${date}`,
    yesterday: (date: string) => `Вчора, ${date}`,
    splitting: "Сцена розбивається на шоти",
    failed: "Сцену не вдалося розбити на шоти",
    createdAt: (time: string) => `Створено о ${time}`,
    actions: (title: string) => `Дії зі сценою ${title}`,
    newVersion: "Нова версія",
    archive: "Архівувати",
    restore: "Повернути з архіву",
    archivedBefore: "Сцену \"",
    archivedAfter: "\" перенесено в архів",
    undo: "Повернути",
    archiveTitle: "Архів",
    archiveLabel: "Архів сцен",
    archiveEmpty: "В архіві порожньо",
    delete: "Видалити",
    deleteTitle: (title: string) => `Видалити сцену «${title}»?`,
    deleteText: "Шоти й дублі зникнуть назавжди",
    cancel: "Скасувати",
  },

  progress: (approved: number, total: number) =>
    total > 0 && approved === total
      ? `Усі шоти затверджено: ${approved}`
      : `${approved} з ${total} шотів затверджено`,

  newScene: {
    title: "Нова сцена",
    versionTitle: "Нова версія сцени",
    intro:
      "Вставте текст сцени. AI розіб'є його на шоти, а ви згенеруєте кадри й затвердите найкращі.",
    placeholder: "Текст сцени: заголовок, дії та репліки з іменами персонажів, як у сценарії",
    scene: "Сцена",
    characters: "Персонажі",
    sample: "Вставити приклад",
    split: "Розбити на шоти",
    versionNote: "Буде створено нову сцену. Поточна залишиться без змін.",
    sourceUnavailable: "Не вдалося завантажити текст сцени",
    keyHelp: {
      add: "Додайте",
      toFile: "у файл",
      check: "Перевірте",
      inFile: "у файлі",
      restart: "і перезапустіть застосунок.",
      getKey: "Отримати безкоштовний ключ",
    },
  },

  character: {
    create: "Створити персонажа",
    edit: (name: string) => `Редагувати персонажа ${name}`,
    outside: "Не в сцені",
    noneInShots: "Немає в шотах",
    notListed: "немає у списку",
    all: (hidden: number) => `Усі персонажі, ще ${hidden}`,
    editOutside: (name: string) => `Редагувати персонажа ${name} (немає в цій сцені)`,
    created: (name: string) => `Персонажа ${name} створено`,
    saved: (name: string) => `Персонажа ${name} збережено`,
    fields: { name: "Ім'я", look: "Зовнішність", outfit: "Початковий одяг" },
    titleHint: "Спільний для всіх сцен",
    createHint:
      "У цій сцені його можна додати до шота. Щоб він з'явився в розбивці, створіть нову версію сцени.",
    hints: {
      name: "Має збігатися з іменем у тексті сцени",
      look: "Дублі незатверджених шотів стануть застарілими в усіх сценах. Затверджені не зміняться.",
      outfit:
        "Для нових розбивок і коли додаєте персонажа в шот. Готові шоти не зміняться.",
    },
    changedElsewhere: (value: string) => `Змінено в іншому вікні: ${value}`,
  },

  failure: {
    title: (code: BreakdownErrorCode | null) =>
      (code && FAILURE_TITLE[code]) ?? "Не вдалося розбити сцену",
    unknown: "Причина невідома. Спробуйте ще раз.",
    textChanged: "Текст змінено, тому його можна розбити лише як нову сцену",
  },

  splitting: "Розбиваємо на шоти",
  splittingUsual: "Зазвичай до хвилини. Можна працювати з іншими сценами",
  splittingLong: "Триває довше, ніж зазвичай. Сцена з'явиться, щойно буде готова",

  discard: {
    title: "Закрити без збереження?",
    text: "Зміни буде втрачено",
    stay: "Продовжити редагування",
    leave: "Не зберігати",
  },

  closeToast: "Закрити сповіщення",

  sceneMissing: {
    title: "Сцену не знайдено",
    text: "Її видалили, або адреса неправильна.",
  },
  sceneUnavailable: "Не вдалося відкрити сцену",

  board: {
    generateAll: "Згенерувати всі",
    retryFailed: "Повторити невдалі",
    runLabel: (label: string, n: number) => `${label}, шотів: ${n}`,
    strip: "Шоти сцени за тривалістю",
    approved: "затверджено",
    duration: (seconds: string) => `Тривалість сцени ${seconds}`,
    sceneText: "Текст сцени",
    remarks: "Зауваження до сцени",
    cut: "Монтаж",
    newVersion: "Змінити текст і розбити заново",
    splitByReserve: (model: string) => `Розбито запасною моделлю: ${model}`,
  },

  approveAll: {
    button: "Затвердити всі",
    label: (n: number) => `Затвердити всі показані дублі, шотів: ${n}`,
    approvedAll: (n: number) => `Затверджено ${plural(n, "шот", "шоти", "шотів")}`,
    approvedSome: (n: number, all: number) => `Затверджено ${n} із ${all}`,
    undo: "Скасувати",
    skipped: {
      shot_not_found: "Нічого не затверджено: цих шотів уже немає",
      take_not_found: "Нічого не затверджено: цих дублів уже немає",
      unfinished: "Нічого не затверджено: дублі ще не готові",
      stale: "Нічого не затверджено: шоти змінилися, і ці дублі застаріли",
      already_approved: "Ці шоти вже затверджено",
      has_issues: "Нічого не затверджено: у шотах є що виправити",
      active_take: "Нічого не затверджено: шоти ще генеруються",
      last_take_failed: "Нічого не затверджено: остання генерація не вдалася",
    } satisfies Record<ApprovalSkipReason, string>,
  },

  status: STATUS,
  issue: ISSUE,

  shot: {
    title: (n: number) => `Шот ${n}`,
    seconds: (duration: number) => `${formatNumber(duration)} с`,
    summary: (n: number, duration: number, status: string) =>
      `Шот ${n}, ${formatNumber(duration)} с: ${status.toLowerCase()}`,
    announcement: (n: number, status: string) => `Шот ${n}: ${status.toLowerCase()}`,
    queuedAt: (place: number) => `У черзі · ${place}`,
    edit: (n: number) => `Редагувати шот ${n}`,
    fix: "Виправити шот",
    generate: "Згенерувати",
    generateAgain: "Згенерувати ще раз",
    generateLabel: (n: number, label: string) => `${label}, шот ${n}`,
    approve: "Затвердити",
    unapprove: "Зняти затвердження",
    unapproveOutdates: "Зняти затвердження. Кадр застаріє: потрібна нова генерація.",
    compare: (n: number) => `Порівняти дублі шота ${n}`,
    enlarge: (n: number) => `Відкрити кадр шота ${n} на весь екран`,
    zoom: "Наблизити кадр",
    noTakes: "Дублів ще немає",
    imageFailed: "Зображення не завантажилось",
    reloadImage: "Завантажити ще раз",
    imageLoading: "Кадр завантажується",
    cannotApprove: {
      loading: "Затвердити: кадр ще завантажується",
      failed: "Затвердити: кадр не завантажився",
    },
    tooLong: (count: number, limit: number, duration: number) =>
      `${words(count)}, а за ${formatNumber(duration)} с вміщується ${limit}`,
  },

  take: {
    name: (n: number) => `Дубль ${n}`,
    stale: "застарілий",
    approved: "затверджений",
  },

  takes: {
    title: (n: number) => `Шот ${n}: дублі`,
    all: (hidden: number) => `Усі дублі, ще ${hidden}`,
    approved: "Затверджено",
    stale: "Застарілий",
    prompt: (n: number) => `Промпт: дубль ${n}`,
  },

  edit: {
    form: (n: number) => `Редагування шота ${n}`,
    duration: "Тривалість, секунд",
    characters: "Персонажі в кадрі",
    action: "Дія",
    line: "Репліка",
    speaker: "Хто говорить",
    silent: "Без слів",
    wordCount: (count: number, limit: number) => `${words(count)} з ${limit}`,
    stretch: (seconds: number) => `Збільшити до ${seconds} с`,
    replaceWith: (name: string) => `Замінити на ${name}`,
    replaceFirst: "Щоб зберегти, замініть невідомого персонажа",
    acceptLine: "Залишити репліку як є",
    changedElsewhere: {
      duration: (value: string) => `Тривалість змінено в іншому вікні: ${value} с`,
      characters: (value: string) => `Персонажів змінено в іншому вікні: ${value}`,
      action: (value: string) => `Дію змінено в іншому вікні: ${value}`,
      line: (value: string) => `Репліку змінено в іншому вікні: ${value}`,
    },
    losesApproval: "Затвердження зніметься.",
    outdatesPicture: "Кадр застаріє: потрібна нова генерація.",
    outdatesGenerating: "Кадр, що генерується, застаріє.",
    save: "Зберегти",
    cancel: "Скасувати",
  },

  settings: {
    title: "Налаштування",
    save: "Зберегти",
    saved: "Збережено",
    fields: {
      minShotDurationSec: "Мінімальна тривалість шота",
      maxShotDurationSec: "Максимальна тривалість шота",
      wordsPerSecond: "Темп мовлення",
      llmCorrectionAttempts: "Спроби AI виправити помилку",
      llmModelId: "Модель Gemini",
      reserveLlmModelId: "Запасна модель",
    } satisfies Record<keyof Settings, string>,
    units: {
      minShotDurationSec: "с",
      maxShotDurationSec: "с",
      wordsPerSecond: "сл/с",
      llmCorrectionAttempts: "",
      llmModelId: "",
      reserveLlmModelId: "",
    } satisfies Record<keyof Settings, string>,
    hints: {
      wordsPerSecond:
        "Скільки слів персонаж каже за секунду: так перевіряємо, чи вміщується репліка в шот, також у вже розбитих сценах. При 2,5 сл/с шот на 4 с вміщує до 10 слів.",
      reserveLlmModelId: "Якщо основна перевантажена, не відповідає або вичерпала ліміт",
    } as Partial<Record<keyof Settings, string>>,
  },

  models: {
    choose: "Виберіть модель",
    none: "Без запасної",
    edit: "Змінити модель",
    editLabel: (title: string) => `Змінити модель ${title}`,
    add: "Додати модель",
    title: "Назва",
    name: "Модель у Gemini",
    fromNextBreakdown: "Діятиме з наступної розбивки",
    nameHint: "Точна назва з документації Gemini",
    namePlaceholder: "gemini-3.8-flash",
    checking: "Перевіряємо модель у Google…",
    save: "Додати",
    delete: (title: string) => `Видалити модель ${title}`,
    deleteTitle: (title: string) => `Видалити модель «${title}»?`,
    deleteText: "Потім її можна додати знову",
    confirmDelete: "Видалити",
    cancel: "Скасувати",
    deleted: (title: string) => `Модель ${title} видалено`,
  },

  queue: {
    title: "Черга",
    slots: (busy: number, all: number) => `Генерується ${busy} з ${all} можливих`,
    needsYou: "Чекають на вас",
    generating: "Генерується",
    waiting: "У черзі",
    todo: { fix: "Виправити", error: "Перезапустити", ready: "Обрати дубль" },
    todoLabel: {
      fix: (n: number) => `Виправити шот ${n}`,
      error: (n: number) => `Перезапустити шот ${n}`,
      ready: (n: number) => `Обрати дубль, шот ${n}`,
    },
    otherScene: (n: number, title: string) => `Шот ${n}, інша сцена: ${title}`,
    drag: {
      handle: (name: string) => `Перемістити в черзі: ${name}`,
      role: "елемент, який можна перемістити",
      help: "Пробіл, щоб узяти. Стрілки вгору і вниз, щоб перемістити. Ще раз пробіл, щоб покласти, Escape, щоб скасувати.",
      lifted: (name: string, place: number) => `${name}: взято, місце ${place}`,
      moved: (name: string, place: number) => `${name}: місце ${place}`,
      dropped: (name: string, place: number) => `${name}: покладено, місце ${place}`,
      canceled: (name: string) => `${name}: переміщення скасовано`,
      started: (name: string) => `${name} уже генерується, тому його місце не змінити`,
      gone: (name: string) => `${name} уже не в черзі`,
    },
  },

  errors: {
    noConnection: "Немає зв'язку із сервером. Спробуйте ще раз.",
    serverDown: "Сервер не відповідає. Спробуйте ще раз.",
    unexpectedAnswer:
      "Сервер надіслав неочікувану відповідь. Оновіть сторінку, а якщо не допоможе, перезапустіть застосунок.",
  },
} as const;
