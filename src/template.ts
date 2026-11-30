// Исходный шаблон чек-листа. Новые заказы всегда создаются по нему,
// изменения порядка внутри заказа сюда не попадают. Правка шаблона не трогает уже созданные заказы:
// их задачи хранят свой этап и позицию.

export type Flags = { novelties: boolean; chz: boolean; atk: boolean };

export const STAGES = [
  { id: 'start', title: 'Запуск заказа' },
  { id: 'prep', title: 'Подготовка' },
  { id: 'ship', title: 'Отгрузка' },
  { id: 'docs', title: 'Документы и доставка' },
  { id: 'customs', title: 'Таможня и закрытие' },
  { id: 'extra', title: 'Дополнительные задачи' },
] as const;

export type StageId = (typeof STAGES)[number]['id'];

export type TemplateTask = {
  key: string;
  title: string;
  stage: StageId;
  when?: (f: Flags) => boolean;
  note?: (f: Flags) => string;
  etaOffset?: number; // дата = ETA + offset дней
};

const nov = (f: Flags) => f.novelties;
const chz = (f: Flags) => f.chz;

export const TEMPLATE: TemplateTask[] = [
  { key: 'nat_catalog', title: 'Добавить товар в национальный каталог', stage: 'start', when: (f) => f.chz && f.novelties },
  { key: 'erp', title: 'Завести заказ в 1С', stage: 'start' },
  { key: 'prepay', title: 'Внести предоплату', stage: 'start' },

  // Порядок — как в брифе владельца: макет и образцы идут после этикеток (и задач ЧЗ рядом с ними).
  { key: 'pack', title: 'Согласовать упаковку / логотип / открытку', stage: 'prep' },
  { key: 'labels', title: 'Сделать этикетки', stage: 'prep' },
  { key: 'chz_topup', title: 'Пополнить счёт «Честного знака»', stage: 'prep', when: chz },
  { key: 'chz_emit', title: 'Эмитировать коды', stage: 'prep', when: chz },
  { key: 'design', title: 'Согласовать макет / дизайн', stage: 'prep', when: nov },
  { key: 'samples_ok', title: 'Согласовать образцы', stage: 'prep', when: nov, note: () => 'Срок — когда поставщик должен изготовить образцы.' },
  { key: 'confirm_ready', title: 'Подтвердить ещё раз дату готовности', stage: 'prep' },

  { key: 'book', title: 'Забукировать судно', stage: 'ship', note: () => 'После букинга заполните транспортные данные.' },
  { key: 'load_date', title: 'Указать дату загрузки контейнера', stage: 'ship' },
  { key: 'photo_req', title: 'Запросить фотоотчёт по готовности', stage: 'ship' },
  { key: 'photo_check', title: 'Проверить фотоотчёт', stage: 'ship' },
  { key: 'samples_send', title: 'Отправить образцы', stage: 'ship', when: nov, note: () => 'По готовности заказа получить образцы.' },
  { key: 'load_check', title: 'Проверить загрузку контейнера', stage: 'ship' },
  { key: 'invoice', title: 'Проверить упаковочный и финальный инвойс', stage: 'ship' },
  { key: 'gsheet', title: 'Обновила данные в Google-таблице?', stage: 'ship' },
  { key: 'erp_upd', title: 'Обновила данные в 1С?', stage: 'ship' },
  { key: 'nov_task', title: 'Поставить задачу на новинки', stage: 'ship', when: nov },
  { key: 'balance', title: 'Оплатили ли баланс?', stage: 'ship' },
  { key: 'departed', title: 'Контейнер вышел', stage: 'ship' },

  { key: 'bl', title: 'Запросить коносамент', stage: 'docs', when: chz },
  { key: 'codes_apply', title: 'Сделать нанесение кодов', stage: 'docs', when: chz },
  { key: 'atk', title: 'Сделать АТК', stage: 'docs', when: (f) => f.chz && f.atk, note: () => 'Список АТК нужен для пакета документов.' },
  { key: 'codes_export', title: 'Сделать выгрузку списка кодов для таможни', stage: 'docs', when: (f) => f.chz && !f.atk, note: () => 'Удалить ненужные скобки, оставить артикулы. Список кодов нужен для пакета документов.' },
  {
    key: 'docs_pack', title: 'Сделала пакет документов? УНК точно добавила?', stage: 'docs',
    note: (f) => (f.chz ? (f.atk ? 'Приложить список АТК.' : 'Приложить список кодов для таможни.') : ''),
  },
  { key: 'tp_calc', title: 'Получить расчёт ТП', stage: 'docs', etaOffset: -3 },
  { key: 'telex', title: 'Китаец прислал телекс?', stage: 'docs', etaOffset: -2 },

  { key: 'gtd', title: 'ГТД выпущена', stage: 'customs' },
  { key: 'circulation', title: 'Ввод в оборот', stage: 'customs', when: chz, note: (f) => (f.atk ? 'Через АТК, затем расформировать АТК.' : 'По списку кодов.') },
  { key: 'atk_disband', title: 'Расформировать АТК', stage: 'customs', when: (f) => f.chz && f.atk },
];

export const templateFor = (f: Flags) => TEMPLATE.filter((t) => !t.when || t.when(f));
export const templateIndex = (key: string) => TEMPLATE.findIndex((t) => t.key === key);
export const stageIndex = (id: string) => STAGES.findIndex((s) => s.id === id);
