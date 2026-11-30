/**
 * Совместимость с уже сохранёнными данными: у владельца есть настоящие данные на устройствах (localStorage)
 * и на сервере. Новая версия должна читать их без изменений, перенести в IndexedDB без потерь и не
 * переставлять задачи уже созданных заказов (новый порядок шаблона — только для новых заказов).
 *
 * OLD_STATE ниже — состояние, сохранённое ПРЕЖНЕЙ версией кода (src/store.ts до исправлений) после обычной
 * работы: 2 контейнера (один в архиве), 3 заказа (активный с новинками и ЧЗ по старому шаблону — «Поставить
 * задачу на новинки» в «Запуске заказа», «Подтвердить дату» перетащена наверх «Подготовки», «Проверить
 * фотоотчёт» перенесена в «Дополнительные»; два завершённых), своя задача, задача в корзине, комментарии
 * без поля deletedAt, история транспорта, отметки напоминаний.
 *
 * Запуск: npx vitest run tests/store-compat.spec.ts
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { State, Task } from '../src/store';

const OLD_STATE = {
  "version": 1,
  "containers": [
    {"id": "00000000-0000-4000-8000-000000000001", "number": "MSCU 123456-7", "name": "123 контейнер", "createdAt": 1793689200000, "pos": 1, "archived": false, "deletedAt": null, "transport": {"etd": "2026-12-20", "eta": "2027-01-25", "loadDate": null, "freight": {"amount": 4500, "cur": "USD"}, "rail": {"amount": null, "cur": "RUB"}}},
    {"id": "00000000-0000-4000-8000-000000000062", "number": "TGHU 765432-1", "name": "112 контейнер", "createdAt": 1793867400000, "pos": 2, "archived": true, "deletedAt": null, "transport": {"etd": null, "eta": null, "loadDate": null, "freight": {"amount": null, "cur": "USD"}, "rail": {"amount": null, "cur": "RUB"}}},
  ],
  "orders": [
    {"name": "Синий глаз", "novelties": true, "chz": true, "atk": false, "placedAt": "2026-10-20", "readyAt": "2026-12-15", "amount": 12000, "discount": true, "advance": 3000, "deposit": 1200, "id": "00000000-0000-4000-8000-000000000002", "containerId": "00000000-0000-4000-8000-000000000001", "status": "active", "doneAt": null, "createdAt": 1793689200000, "pos": 1, "deletedAt": null},
    {"name": "Игрушки", "novelties": false, "chz": false, "atk": false, "placedAt": "2026-10-20", "readyAt": "2026-12-15", "amount": 5400.5, "discount": false, "advance": 3000, "deposit": 1200, "id": "00000000-0000-4000-8000-000000000034", "containerId": "00000000-0000-4000-8000-000000000001", "status": "done", "doneAt": 1793867400000, "createdAt": 1793689200000, "pos": 2, "deletedAt": null},
    {"name": "Посуда", "novelties": false, "chz": true, "atk": true, "placedAt": "2026-10-20", "readyAt": "2026-12-15", "amount": 12000, "discount": true, "advance": 3000, "deposit": 1200, "id": "00000000-0000-4000-8000-000000000063", "containerId": "00000000-0000-4000-8000-000000000062", "status": "done", "doneAt": 1793867400000, "createdAt": 1793867400000, "pos": 1, "deletedAt": null},
  ],
  "tasks": [
    {"id": "00000000-0000-4000-8000-000000000003", "orderId": "00000000-0000-4000-8000-000000000002", "key": "nat_catalog", "title": "Добавить товар в национальный каталог", "kind": "conditional", "stage": "start", "pos": 0, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000004", "orderId": "00000000-0000-4000-8000-000000000002", "key": "erp", "title": "Завести заказ в 1С", "kind": "standard", "stage": "start", "pos": 1, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000005", "orderId": "00000000-0000-4000-8000-000000000002", "key": "prepay", "title": "Внести предоплату", "kind": "standard", "stage": "start", "pos": 2, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000006", "orderId": "00000000-0000-4000-8000-000000000002", "key": "nov_task", "title": "Поставить задачу на новинки", "kind": "conditional", "stage": "start", "pos": 3, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [{"at": 1793867400000, "from": false, "to": true}, {"at": 1793867400000, "from": true, "to": false}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000007", "orderId": "00000000-0000-4000-8000-000000000002", "key": "design", "title": "Согласовать макет / дизайн", "kind": "conditional", "stage": "prep", "pos": 1, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000008", "orderId": "00000000-0000-4000-8000-000000000002", "key": "pack", "title": "Согласовать упаковку / логотип / открытку", "kind": "standard", "stage": "prep", "pos": 2, "due": "2026-11-10", "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000009", "orderId": "00000000-0000-4000-8000-000000000002", "key": "samples_ok", "title": "Согласовать образцы", "kind": "conditional", "stage": "prep", "pos": 3, "due": null, "etaOffset": null, "note": "Срок — когда поставщик должен изготовить образцы.", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000010", "orderId": "00000000-0000-4000-8000-000000000002", "key": "labels", "title": "Сделать этикетки", "kind": "standard", "stage": "prep", "pos": 4, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000011", "orderId": "00000000-0000-4000-8000-000000000002", "key": "chz_topup", "title": "Пополнить счёт «Честного знака»", "kind": "conditional", "stage": "prep", "pos": 5, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000012", "orderId": "00000000-0000-4000-8000-000000000002", "key": "chz_emit", "title": "Эмитировать коды", "kind": "conditional", "stage": "prep", "pos": 6, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000013", "orderId": "00000000-0000-4000-8000-000000000002", "key": "confirm_ready", "title": "Подтвердить ещё раз дату готовности", "kind": "standard", "stage": "prep", "pos": 0, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000014", "orderId": "00000000-0000-4000-8000-000000000002", "key": "book", "title": "Забукировать судно", "kind": "standard", "stage": "ship", "pos": 11, "due": null, "etaOffset": null, "note": "После букинга заполните транспортные данные.", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000015", "orderId": "00000000-0000-4000-8000-000000000002", "key": "load_date", "title": "Указать дату загрузки контейнера", "kind": "standard", "stage": "ship", "pos": 12, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000016", "orderId": "00000000-0000-4000-8000-000000000002", "key": "photo_req", "title": "Запросить фотоотчёт по готовности", "kind": "standard", "stage": "ship", "pos": 13, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000017", "orderId": "00000000-0000-4000-8000-000000000002", "key": "photo_check", "title": "Проверить фотоотчёт", "kind": "standard", "stage": "extra", "pos": 0, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000018", "orderId": "00000000-0000-4000-8000-000000000002", "key": "samples_send", "title": "Отправить образцы", "kind": "conditional", "stage": "ship", "pos": 15, "due": null, "etaOffset": null, "note": "По готовности заказа получить образцы.", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000019", "orderId": "00000000-0000-4000-8000-000000000002", "key": "load_check", "title": "Проверить загрузку контейнера", "kind": "standard", "stage": "ship", "pos": 16, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000020", "orderId": "00000000-0000-4000-8000-000000000002", "key": "invoice", "title": "Проверить упаковочный и финальный инвойс", "kind": "standard", "stage": "ship", "pos": 17, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000021", "orderId": "00000000-0000-4000-8000-000000000002", "key": "gsheet", "title": "Обновила данные в Google-таблице?", "kind": "standard", "stage": "ship", "pos": 18, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000022", "orderId": "00000000-0000-4000-8000-000000000002", "key": "erp_upd", "title": "Обновила данные в 1С?", "kind": "standard", "stage": "ship", "pos": 19, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000023", "orderId": "00000000-0000-4000-8000-000000000002", "key": "balance", "title": "Оплатили ли баланс?", "kind": "standard", "stage": "ship", "pos": 20, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000024", "orderId": "00000000-0000-4000-8000-000000000002", "key": "departed", "title": "Контейнер вышел", "kind": "standard", "stage": "ship", "pos": 21, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000025", "orderId": "00000000-0000-4000-8000-000000000002", "key": "bl", "title": "Запросить коносамент", "kind": "conditional", "stage": "docs", "pos": 22, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000026", "orderId": "00000000-0000-4000-8000-000000000002", "key": "codes_apply", "title": "Сделать нанесение кодов", "kind": "conditional", "stage": "docs", "pos": 23, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000027", "orderId": "00000000-0000-4000-8000-000000000002", "key": "codes_export", "title": "Сделать выгрузку списка кодов для таможни", "kind": "conditional", "stage": "docs", "pos": 24, "due": null, "etaOffset": null, "note": "Удалить ненужные скобки, оставить артикулы. Список кодов нужен для пакета документов.", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000028", "orderId": "00000000-0000-4000-8000-000000000002", "key": "docs_pack", "title": "Сделала пакет документов? УНК точно добавила?", "kind": "standard", "stage": "docs", "pos": 25, "due": null, "etaOffset": null, "note": "Приложить список кодов для таможни.", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000029", "orderId": "00000000-0000-4000-8000-000000000002", "key": "tp_calc", "title": "Получить расчёт ТП", "kind": "standard", "stage": "docs", "pos": 26, "due": null, "etaOffset": -3, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000030", "orderId": "00000000-0000-4000-8000-000000000002", "key": "telex", "title": "Китаец прислал телекс?", "kind": "standard", "stage": "docs", "pos": 27, "due": null, "etaOffset": -2, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000031", "orderId": "00000000-0000-4000-8000-000000000002", "key": "gtd", "title": "ГТД выпущена", "kind": "standard", "stage": "customs", "pos": 28, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000032", "orderId": "00000000-0000-4000-8000-000000000002", "key": "circulation", "title": "Ввод в оборот", "kind": "conditional", "stage": "customs", "pos": 29, "due": null, "etaOffset": null, "note": "По списку кодов.", "done": false, "doneAt": null, "history": [], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000035", "orderId": "00000000-0000-4000-8000-000000000034", "key": "erp", "title": "Завести заказ в 1С", "kind": "standard", "stage": "start", "pos": 0, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000036", "orderId": "00000000-0000-4000-8000-000000000034", "key": "prepay", "title": "Внести предоплату", "kind": "standard", "stage": "start", "pos": 1, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000037", "orderId": "00000000-0000-4000-8000-000000000034", "key": "pack", "title": "Согласовать упаковку / логотип / открытку", "kind": "standard", "stage": "prep", "pos": 2, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000038", "orderId": "00000000-0000-4000-8000-000000000034", "key": "labels", "title": "Сделать этикетки", "kind": "standard", "stage": "prep", "pos": 3, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000039", "orderId": "00000000-0000-4000-8000-000000000034", "key": "confirm_ready", "title": "Подтвердить ещё раз дату готовности", "kind": "standard", "stage": "prep", "pos": 4, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000040", "orderId": "00000000-0000-4000-8000-000000000034", "key": "book", "title": "Забукировать судно", "kind": "standard", "stage": "ship", "pos": 5, "due": null, "etaOffset": null, "note": "После букинга заполните транспортные данные.", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000041", "orderId": "00000000-0000-4000-8000-000000000034", "key": "load_date", "title": "Указать дату загрузки контейнера", "kind": "standard", "stage": "ship", "pos": 6, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000042", "orderId": "00000000-0000-4000-8000-000000000034", "key": "photo_req", "title": "Запросить фотоотчёт по готовности", "kind": "standard", "stage": "ship", "pos": 7, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000043", "orderId": "00000000-0000-4000-8000-000000000034", "key": "photo_check", "title": "Проверить фотоотчёт", "kind": "standard", "stage": "ship", "pos": 8, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000044", "orderId": "00000000-0000-4000-8000-000000000034", "key": "load_check", "title": "Проверить загрузку контейнера", "kind": "standard", "stage": "ship", "pos": 9, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000045", "orderId": "00000000-0000-4000-8000-000000000034", "key": "invoice", "title": "Проверить упаковочный и финальный инвойс", "kind": "standard", "stage": "ship", "pos": 10, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000046", "orderId": "00000000-0000-4000-8000-000000000034", "key": "gsheet", "title": "Обновила данные в Google-таблице?", "kind": "standard", "stage": "ship", "pos": 11, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000047", "orderId": "00000000-0000-4000-8000-000000000034", "key": "erp_upd", "title": "Обновила данные в 1С?", "kind": "standard", "stage": "ship", "pos": 12, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000048", "orderId": "00000000-0000-4000-8000-000000000034", "key": "balance", "title": "Оплатили ли баланс?", "kind": "standard", "stage": "ship", "pos": 13, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000049", "orderId": "00000000-0000-4000-8000-000000000034", "key": "departed", "title": "Контейнер вышел", "kind": "standard", "stage": "ship", "pos": 14, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000050", "orderId": "00000000-0000-4000-8000-000000000034", "key": "docs_pack", "title": "Сделала пакет документов? УНК точно добавила?", "kind": "standard", "stage": "docs", "pos": 15, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000051", "orderId": "00000000-0000-4000-8000-000000000034", "key": "tp_calc", "title": "Получить расчёт ТП", "kind": "standard", "stage": "docs", "pos": 16, "due": null, "etaOffset": -3, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000052", "orderId": "00000000-0000-4000-8000-000000000034", "key": "telex", "title": "Китаец прислал телекс?", "kind": "standard", "stage": "docs", "pos": 17, "due": null, "etaOffset": -2, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000053", "orderId": "00000000-0000-4000-8000-000000000034", "key": "gtd", "title": "ГТД выпущена", "kind": "standard", "stage": "customs", "pos": 18, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793689200000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000059", "orderId": "00000000-0000-4000-8000-000000000002", "key": null, "title": "Позвонить на склад", "kind": "custom", "stage": "ship", "pos": 22, "due": "2026-11-12", "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000061", "orderId": "00000000-0000-4000-8000-000000000002", "key": null, "title": "Лишняя", "kind": "custom", "stage": "extra", "pos": 1, "due": null, "etaOffset": null, "note": "", "done": false, "doneAt": null, "history": [], "createdAt": 1793867400000, "deletedAt": 1793867400000},
    {"id": "00000000-0000-4000-8000-000000000064", "orderId": "00000000-0000-4000-8000-000000000063", "key": "erp", "title": "Завести заказ в 1С", "kind": "standard", "stage": "start", "pos": 0, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000065", "orderId": "00000000-0000-4000-8000-000000000063", "key": "prepay", "title": "Внести предоплату", "kind": "standard", "stage": "start", "pos": 1, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000066", "orderId": "00000000-0000-4000-8000-000000000063", "key": "pack", "title": "Согласовать упаковку / логотип / открытку", "kind": "standard", "stage": "prep", "pos": 2, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000067", "orderId": "00000000-0000-4000-8000-000000000063", "key": "labels", "title": "Сделать этикетки", "kind": "standard", "stage": "prep", "pos": 3, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000068", "orderId": "00000000-0000-4000-8000-000000000063", "key": "chz_topup", "title": "Пополнить счёт «Честного знака»", "kind": "conditional", "stage": "prep", "pos": 4, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000069", "orderId": "00000000-0000-4000-8000-000000000063", "key": "chz_emit", "title": "Эмитировать коды", "kind": "conditional", "stage": "prep", "pos": 5, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000070", "orderId": "00000000-0000-4000-8000-000000000063", "key": "confirm_ready", "title": "Подтвердить ещё раз дату готовности", "kind": "standard", "stage": "prep", "pos": 6, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000071", "orderId": "00000000-0000-4000-8000-000000000063", "key": "book", "title": "Забукировать судно", "kind": "standard", "stage": "ship", "pos": 7, "due": null, "etaOffset": null, "note": "После букинга заполните транспортные данные.", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000072", "orderId": "00000000-0000-4000-8000-000000000063", "key": "load_date", "title": "Указать дату загрузки контейнера", "kind": "standard", "stage": "ship", "pos": 8, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000073", "orderId": "00000000-0000-4000-8000-000000000063", "key": "photo_req", "title": "Запросить фотоотчёт по готовности", "kind": "standard", "stage": "ship", "pos": 9, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000074", "orderId": "00000000-0000-4000-8000-000000000063", "key": "photo_check", "title": "Проверить фотоотчёт", "kind": "standard", "stage": "ship", "pos": 10, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000075", "orderId": "00000000-0000-4000-8000-000000000063", "key": "load_check", "title": "Проверить загрузку контейнера", "kind": "standard", "stage": "ship", "pos": 11, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000076", "orderId": "00000000-0000-4000-8000-000000000063", "key": "invoice", "title": "Проверить упаковочный и финальный инвойс", "kind": "standard", "stage": "ship", "pos": 12, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000077", "orderId": "00000000-0000-4000-8000-000000000063", "key": "gsheet", "title": "Обновила данные в Google-таблице?", "kind": "standard", "stage": "ship", "pos": 13, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000078", "orderId": "00000000-0000-4000-8000-000000000063", "key": "erp_upd", "title": "Обновила данные в 1С?", "kind": "standard", "stage": "ship", "pos": 14, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000079", "orderId": "00000000-0000-4000-8000-000000000063", "key": "balance", "title": "Оплатили ли баланс?", "kind": "standard", "stage": "ship", "pos": 15, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000080", "orderId": "00000000-0000-4000-8000-000000000063", "key": "departed", "title": "Контейнер вышел", "kind": "standard", "stage": "ship", "pos": 16, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000081", "orderId": "00000000-0000-4000-8000-000000000063", "key": "bl", "title": "Запросить коносамент", "kind": "conditional", "stage": "docs", "pos": 17, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000082", "orderId": "00000000-0000-4000-8000-000000000063", "key": "codes_apply", "title": "Сделать нанесение кодов", "kind": "conditional", "stage": "docs", "pos": 18, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000083", "orderId": "00000000-0000-4000-8000-000000000063", "key": "atk", "title": "Сделать АТК", "kind": "conditional", "stage": "docs", "pos": 19, "due": null, "etaOffset": null, "note": "Список АТК нужен для пакета документов.", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000084", "orderId": "00000000-0000-4000-8000-000000000063", "key": "docs_pack", "title": "Сделала пакет документов? УНК точно добавила?", "kind": "standard", "stage": "docs", "pos": 20, "due": null, "etaOffset": null, "note": "Приложить список АТК.", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000085", "orderId": "00000000-0000-4000-8000-000000000063", "key": "tp_calc", "title": "Получить расчёт ТП", "kind": "standard", "stage": "docs", "pos": 21, "due": null, "etaOffset": -3, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000086", "orderId": "00000000-0000-4000-8000-000000000063", "key": "telex", "title": "Китаец прислал телекс?", "kind": "standard", "stage": "docs", "pos": 22, "due": null, "etaOffset": -2, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000087", "orderId": "00000000-0000-4000-8000-000000000063", "key": "gtd", "title": "ГТД выпущена", "kind": "standard", "stage": "customs", "pos": 23, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000088", "orderId": "00000000-0000-4000-8000-000000000063", "key": "circulation", "title": "Ввод в оборот", "kind": "conditional", "stage": "customs", "pos": 24, "due": null, "etaOffset": null, "note": "Через АТК, затем расформировать АТК.", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
    {"id": "00000000-0000-4000-8000-000000000089", "orderId": "00000000-0000-4000-8000-000000000063", "key": "atk_disband", "title": "Расформировать АТК", "kind": "conditional", "stage": "customs", "pos": 25, "due": null, "etaOffset": null, "note": "", "done": true, "doneAt": 1793867400000, "history": [{"at": 1793867400000, "from": false, "to": true}], "createdAt": 1793867400000, "deletedAt": null},
  ],
  "comments": [
    {"id": "00000000-0000-4000-8000-000000000033", "targetType": "order", "targetId": "00000000-0000-4000-8000-000000000002", "text": "Согласован депозит 10%", "createdAt": 1793689200000, "editedAt": null},
    {"id": "00000000-0000-4000-8000-000000000057", "targetType": "task", "targetId": "00000000-0000-4000-8000-000000000008", "text": "Этикетки — у дизайнера", "createdAt": 1793867400000, "editedAt": null},
    {"id": "00000000-0000-4000-8000-000000000058", "targetType": "container", "targetId": "00000000-0000-4000-8000-000000000001", "text": "Склад в Подольске, ворота 3", "createdAt": 1793867400000, "editedAt": 1793867400000},
    {"id": "00000000-0000-4000-8000-000000000060", "targetType": "task", "targetId": "00000000-0000-4000-8000-000000000059", "text": "уточнить адрес", "createdAt": 1793867400000, "editedAt": null},
    {"id": "00000000-0000-4000-8000-000000000090", "targetType": "order", "targetId": "00000000-0000-4000-8000-000000000063", "text": "старый заказ", "createdAt": 1793867400000, "editedAt": null},
  ],
  "transportHistory": [
    {"id": "00000000-0000-4000-8000-000000000054", "containerId": "00000000-0000-4000-8000-000000000001", "field": "etd", "from": "—", "to": "2026-12-20", "at": 1793867400000},
    {"id": "00000000-0000-4000-8000-000000000055", "containerId": "00000000-0000-4000-8000-000000000001", "field": "eta", "from": "—", "to": "2027-01-25", "at": 1793867400000},
    {"id": "00000000-0000-4000-8000-000000000056", "containerId": "00000000-0000-4000-8000-000000000001", "field": "freight", "from": "—", "to": "4 500 $", "at": 1793867400000},
  ],
  "notified": {"task:00000000-0000-4000-8000-000000000006": "", "task:00000000-0000-4000-8000-000000000008": "2026-11-05"},
  "lastBackup": "2026-11-05",
};

const KEY_STATE = 'kontrol-postavok:v1';
const KEY_BACKUPS = 'kontrol-postavok:backups';
const KEY_BASE = 'kontrol-postavok:sync-base';
const O1 = '00000000-0000-4000-8000-000000000002'; // активный, новинки + ЧЗ, старый шаблон
const O2 = '00000000-0000-4000-8000-000000000034'; // завершён
const O3 = '00000000-0000-4000-8000-000000000063'; // завершён, контейнер в архиве
const C1 = '00000000-0000-4000-8000-000000000001';
const C2 = '00000000-0000-4000-8000-000000000062';

const old = () => JSON.parse(JSON.stringify(OLD_STATE)) as State;
const clone = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

type Store = typeof import('../src/store');
type Persist = typeof import('../src/persist');

/** Запуск приложения так, как это делает main.tsx: сначала хранилище, потом модули приложения. */
async function boot(): Promise<{ store: Store; persist: Persist }> {
  vi.resetModules();
  const persist = await import('../src/persist');
  await persist.initPersist();
  const store = await import('../src/store');
  return { store, persist };
}

/** Данные на устройстве, как их оставила прежняя версия: всё в localStorage. */
function seedLegacyLocalStorage() {
  const s = old();
  localStorage.setItem(KEY_STATE, JSON.stringify(s));
  localStorage.setItem(KEY_BACKUPS, JSON.stringify([{ at: Date.parse('2026-11-05T08:00:00Z'), reason: 'Ежедневная копия', data: s }]));
  localStorage.setItem(KEY_BASE, JSON.stringify({ version: 64, data: s }));
}

const SORT = ['start', 'prep', 'ship', 'docs', 'customs', 'extra'];
/** Порядок задач заказа так, как его показывает экран (этап, затем позиция). */
const shown = (s: State, orderId: string) => s.tasks
  .filter((t) => t.orderId === orderId && !t.deletedAt)
  .sort((a, b) => SORT.indexOf(a.stage) - SORT.indexOf(b.stage) || a.pos - b.pos)
  .map((t) => `${t.stage}:${t.key ?? t.title}`);
// Подсказки (note), зависящие от параметров, обновляются намеренно — сравниваем место, статус и историю.
const strip = (t: Task) => ({ id: t.id, stage: t.stage, pos: t.pos, done: t.done, history: t.history, title: t.title, due: t.due, deletedAt: t.deletedAt });

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory()); // чистая «база» на каждый тест
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 1, 12, 0));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Старые сохранения (данные владельца)', () => {
  it('переносятся из localStorage в IndexedDB и читаются без единого изменения', async () => {
    seedLegacyLocalStorage();
    const { store, persist } = await boot();
    expect(persist.persistMode()).toBe('indexeddb');
    expect(store.getState()).toEqual(old());
    expect(localStorage.getItem(KEY_STATE)).toBeNull(); // перенесено, а не скопировано
    expect(store.listBackups()).toHaveLength(1);
    expect(persist.readKey<{ version: number }>(persist.KEYS.syncBase)?.version).toBe(64);

    const s = store.getState();
    // Порядок задач старого заказа — прежний, хотя шаблон поменялся.
    expect(store.orderTasks(s, O1).map((t) => `${t.stage}:${t.key ?? t.title}`)).toEqual(shown(old(), O1));
    expect(store.orderTasks(s, O1).filter((t) => t.stage === 'start').map((t) => t.key)).toEqual(['nat_catalog', 'erp', 'prepay', 'nov_task']);
    // Комментарии без поля deletedAt — обычные, видимые.
    expect(s.comments.every((c) => !('deletedAt' in c))).toBe(true);
    expect(store.liveComments(s, 'container', C1).map((c) => c.text)).toEqual(['Склад в Подольске, ворота 3']);
    expect(store.liveComments(s, 'order', O1).map((c) => c.text)).toEqual(['Согласован депозит 10%']);
    // В корзине — только то, что было там раньше.
    expect(store.trashItems(s).map((i) => [i.type, i.title])).toEqual([['task', 'Лишняя']]);
    expect(store.currentOf(s, s.orders.find((o) => o.id === O2)!)).toEqual({ kind: 'done' });
    expect(s.containers.find((c) => c.id === C2)?.archived).toBe(true);
  });

  it('после запуска и обычной работы ничего не теряется, а изменения переживают перезапуск', async () => {
    seedLegacyLocalStorage();
    let { store, persist } = await boot();
    // Что делает приложение при запуске (App.tsx, notify.ts) — уже на следующий день.
    store.dailyBackup();
    store.markNotified('task:00000000-0000-4000-8000-000000000057');
    // Обычные действия пользователя.
    const labels = store.orderTasks(store.getState(), O1).find((t) => t.key === 'labels')!;
    store.toggleTask(labels.id);
    store.addComment('task', labels.id, 'Этикетки готовы');
    const o1 = store.getState().orders.find((o) => o.id === O1)!;
    store.updateOrder(O1, { ...o1, name: 'Синий глаз (зима)' }, false);
    store.removeComment('00000000-0000-4000-8000-000000000090');
    await persist.flushPersist();

    ({ store, persist } = await boot()); // перезапуск
    const s = store.getState();
    const before = old();
    expect(s.containers).toEqual(before.containers);
    expect(s.transportHistory).toEqual(before.transportHistory);
    expect(s.orders.map((o) => (o.id === O1 ? { ...o, name: 'Синий глаз' } : o))).toEqual(before.orders);
    // Задачи: все на месте; изменилась только отмеченная.
    expect(s.tasks.map((t) => t.id)).toEqual(before.tasks.map((t) => t.id));
    for (const t of before.tasks) {
      const now = s.tasks.find((x) => x.id === t.id)!;
      if (t.id === labels.id) expect(now).toMatchObject({ done: true, history: [{ from: false, to: true }], stage: t.stage, pos: t.pos });
      else expect(now).toEqual(t);
    }
    expect(shown(s, O1)).toEqual(shown(before, O1));
    // Комментарии: старые — с прежним текстом, удалённый — в корзине (не стёрт), новый добавлен.
    for (const c of before.comments) expect(s.comments.find((x) => x.id === c.id)?.text).toBe(c.text);
    expect(s.comments.find((x) => x.id === '00000000-0000-4000-8000-000000000090')?.deletedAt).toBeTruthy();
    for (const c of before.comments) {
      if (c.id === '00000000-0000-4000-8000-000000000090') continue;
      expect(store.liveComments(s, c.targetType, c.targetId).map((x) => x.id)).toContain(c.id);
    }
    expect(store.liveComments(s, 'task', labels.id).map((c) => c.text)).toEqual(['Этикетки готовы']);
    expect(store.trashItems(s).map((i) => i.type).sort()).toEqual(['comment', 'task']);
    // Служебное: копии и отметки.
    expect(s.lastBackup).toBe('2026-12-01');
    expect(s.notified['task:00000000-0000-4000-8000-000000000057']).toBe('2026-12-01');
    expect(s.notified['task:00000000-0000-4000-8000-000000000008']).toBe('2026-11-05');
    expect(store.listBackups().map((b) => b.reason)).toEqual(['Ежедневная копия', 'Ежедневная копия']);
    expect(store.listBackups()[1].data).toEqual(before);
    expect(persist.readKey<{ version: number }>(persist.KEYS.syncBase)?.version).toBe(64);
  });

  it('включение параметра в старом заказе не переставляет уже существующие задачи', async () => {
    seedLegacyLocalStorage();
    const { store } = await boot();
    const s0 = store.getState();
    const o2 = s0.orders.find((o) => o.id === O2)!;
    const was = s0.tasks.filter((t) => t.orderId === O2).map(strip);
    store.updateOrder(O2, { ...o2, novelties: true, chz: true }, false);
    const s = store.getState();
    for (const t of was) expect(strip(s.tasks.find((x) => x.id === t.id)!)).toEqual(t);
    expect(s.orders.find((o) => o.id === O2)?.status).toBe('active'); // появились невыполненные задачи
  });

  it('модуль хранилища загрузили раньше IndexedDB — пустое состояние не затирает сохранённое', async () => {
    seedLegacyLocalStorage();
    const first = await boot(); // первый запуск новой версии: перенос в IndexedDB
    await first.persist.flushPersist();
    expect(localStorage.getItem(KEY_STATE)).toBeNull();

    // Неправильный порядок запуска: store раньше initPersist.
    vi.resetModules();
    const store = await import('../src/store');
    expect(store.getState().containers).toEqual([]); // localStorage уже пуст
    const persist = await import('../src/persist');
    await persist.initPersist();
    store.dailyBackup();
    store.addContainer('X-1', 'Новый');
    expect(store.getState().containers.map((c) => c.id).slice(0, 2)).toEqual([C1, C2]);
    expect(store.getState().tasks).toHaveLength(old().tasks.length);
    expect(store.listBackups()[0].data.containers).toHaveLength(2); // копия — с данными, не пустая
    await persist.flushPersist();

    const again = await boot();
    expect(again.store.getState().containers.map((c) => c.name)).toEqual(['123 контейнер', '112 контейнер', 'Новый']);
    expect(again.store.getState().tasks).toHaveLength(old().tasks.length);
  });

  it('без IndexedDB (старый браузер) данные по-прежнему читаются из localStorage и сохраняются туда', async () => {
    vi.stubGlobal('indexedDB', undefined);
    seedLegacyLocalStorage();
    let { store, persist } = await boot();
    expect(persist.persistMode()).toBe('localstorage');
    expect(store.getState()).toEqual(old());
    const erp = store.orderTasks(store.getState(), O1).find((t) => t.key === 'book')!;
    store.toggleTask(erp.id);
    ({ store, persist } = await boot());
    expect(store.getState().tasks.find((t) => t.id === erp.id)?.done).toBe(true);
    expect(store.getState().tasks).toHaveLength(old().tasks.length);
    expect(clone(store.getState().comments)).toEqual(old().comments);
    expect(store.listBackups()).toHaveLength(1);
  });
});
