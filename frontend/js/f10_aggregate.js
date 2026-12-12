import { api, ApiError, registerMock } from "./api.js";
import { el } from "./ui.js";

const functions = {
  count: { label: "Количество", description: "Подсчитывает непустые значения выбранного столбца." },
  sum: { label: "Сумма", description: "Суммирует числовые значения выбранного столбца." },
  mean: { label: "Среднее значение", description: "Вычисляет среднее арифметическое числовых значений." },
  min: { label: "Минимум", description: "Находит наименьшее числовое значение." },
  max: { label: "Максимум", description: "Находит наибольшее числовое значение." },
};
const maxGroups = 50;
const allRows = "Все данные";
const demo = new URLSearchParams(location.search).has("mock");
const datasetsPath = demo ? "/f10-demo/datasets" : "/datasets";
const aggregatePath = (id) => `${datasetsPath}/${id}/aggregate`;
const integer = new Intl.NumberFormat("ru-RU");
const decimal = new Intl.NumberFormat("ru-RU", { maximumSignificantDigits: 17 });
const scientific = new Intl.NumberFormat("ru-RU", { notation: "scientific", maximumSignificantDigits: 17 });
const plural = new Intl.PluralRules("ru-RU");
const columnLabel = (name) => name === "" ? "(Без названия)" : name;

const invalidFunction = "Недопустимая функция агрегации.";
const missingColumn = "Один из выбранных столбцов не найден в датасете.";
const numericColumnRequired = "Для этой функции нужен числовой столбец.";

if (demo) {
  const fixtures = [
    {
      id: 123, name: "Продажи", filename: "sales.json", columns: ["city", "product", "price"], numeric: ["price"],
      rows: [
        { city: "Москва", product: "Монитор", price: 30000 },
        { city: "Москва", product: "Ноутбук", price: 60000 },
        { city: "Казань", product: "Монитор", price: 25000 },
        { city: "Казань", product: "Ноутбук", price: 40000 },
        { city: "Самара", product: "Монитор", price: 25000 },
      ],
    },
    {
      id: 124, name: "Сотрудники", filename: "employees.json",
      columns: ["name", "department", "salary", "Премия & надбавка"], numeric: ["salary", "Премия & надбавка"],
      rows: [
        { name: "Анна", department: "Продажи", salary: 75000, "Премия & надбавка": 2500.5 },
        { name: "Олег", department: "Продажи", salary: null, "Премия & надбавка": -5.75 },
        { name: "Ирина", department: "Аналитика", salary: 62000, "Премия & надбавка": 1e-9 },
        { name: "Лев", department: null, salary: null, "Премия & надбавка": null },
      ],
    },
    {
      id: 125, name: "Пустой датасет", filename: "empty.json", columns: ["city", "price"], numeric: ["price"], rows: [],
    },
    {
      id: 126, name: "Контрольные продажи", filename: "control.json", columns: ["city", "price"], numeric: ["price"],
      rows: [
        { city: "Москва", price: 100 },
        { city: "Москва", price: 200 },
        { city: "Москва", price: null },
        { city: "Казань", price: 400 },
        { city: "Казань", price: 0 },
      ],
    },
  ];

  function summarize(func, values) {
    if (func === "count") return values.length;
    if (!values.length) return null;
    if (func === "min") return Math.min(...values);
    if (func === "max") return Math.max(...values);
    const sum = values.reduce((total, value) => total + value, 0);
    return func === "mean" ? sum / values.length : sum;
  }

  const items = fixtures.map(({ id, name, filename, columns, numeric, rows }) => {
    registerMock("GET", aggregatePath(id), ({ params: { group_by, column, func } }) => {
      if (!Object.hasOwn(functions, func)) throw new ApiError("validation_error", invalidFunction, 400);
      if (!columns.includes(column) || (group_by !== undefined && !columns.includes(group_by))) {
        throw new ApiError("validation_error", missingColumn, 400);
      }
      if (func !== "count" && !numeric.includes(column)) {
        throw new ApiError("validation_error", numericColumnRequired, 400);
      }

      const groups = new Map();
      if (group_by === undefined) groups.set(allRows, []);
      for (const row of rows) {
        const group = group_by === undefined ? allRows : row[group_by] ?? null;
        if (!groups.has(group)) groups.set(group, []);
        const value = row[column];
        if (value != null && value !== "") groups.get(group).push(value);
      }
      const items = [...groups].slice(0, maxGroups).map(([group, values]) => ({ group, value: summarize(func, values) }));
      return { group_by: group_by ?? null, column, func, items };
    });
    return {
      id, name, original_filename: filename, source_type: "json", row_count: rows.length, columns,
      has_cleaned: false, created_at: "2026-11-27T15:00:00Z",
    };
  });
  registerMock("GET", datasetsPath, () => ({ items, total: items.length }));
}

function validDatasets(data) {
  return Array.isArray(data?.items) && data.total === data.items.length
    && data.items.every((dataset) => Number.isSafeInteger(dataset?.id) && typeof dataset.name === "string"
      && Number.isSafeInteger(dataset.row_count) && dataset.row_count >= 0
      && Array.isArray(dataset.columns) && dataset.columns.every((column) => typeof column === "string"))
    && new Set(data.items.map(({ id }) => id)).size === data.total;
}

function validGroup(group) {
  if (group === null || typeof group === "string" || typeof group === "boolean") return true;
  if (typeof group === "number") return Number.isFinite(group);
  return typeof group === "object" && Object.values(group).every(validGroup);
}

function validAggregate(data, { group_by, column, func }) {
  if (data?.column !== column || data.func !== func || !Array.isArray(data.items)) return false;
  const grouped = group_by !== undefined;
  if (grouped ? data.group_by !== group_by : data.group_by != null && data.group_by !== "") return false;
  return data.items.length <= (grouped ? maxGroups : 1) && data.items.every((item) => item !== null
    && typeof item === "object" && (grouped ? validGroup(item.group) : item.group === allRows)
    && (item.value === null || Number.isFinite(item.value)));
}

function errorMessage(error, resource) {
  const datasets = resource === "datasets";
  const fallback = datasets ? "Не удалось получить список датасетов." : "Не удалось выполнить расчёт.";
  if (!(error instanceof ApiError)) return fallback;
  if (error.code === "INVALID_RESPONSE") return error.message;
  if (error.code === "NETWORK") return "Нет связи с сервером. Проверьте подключение и повторите запрос.";
  if ([405, 501].includes(error.status) || (error.status === 404
    && (error.code === "HTTP_ERROR" || /^not found$/i.test(error.message.trim())))) {
    return datasets ? "Маршрут списка датасетов недоступен. Проверьте подключение F4."
      : "Маршрут агрегации недоступен. Проверьте подключение F10 на сервере.";
  }
  if (!datasets && error.status === 404) return "Датасет не найден. Обновите список датасетов.";
  if (!datasets && error.status === 400) {
    const detail = error.message.trim();
    if ([invalidFunction, missingColumn, numericColumnRequired].includes(detail)) return detail;
    if (/\brequires? (?:a )?numeric (?:column|data|values?)\b/i.test(detail)
      || /\bmust be numeric[.!]?$/i.test(detail)) return numericColumnRequired;
    if (/^(?:(?:grouping|aggregation) )?column not found[.!]?$/i.test(detail)) return missingColumn;
    if (/^(?:invalid|unsupported) aggregation function[.!]?$/i.test(detail)) return invalidFunction;
    return "Сервер отклонил параметры агрегации. Проверьте столбцы и функцию.";
  }
  if (error.status >= 500) return `${fallback} Сервер временно недоступен. Повторите запрос позже.`;
  return fallback;
}

function formatNumber(value) {
  const magnitude = Math.abs(value);
  const notation = magnitude !== 0 && (magnitude < 1e-6 || magnitude >= 1e21) ? scientific : decimal;
  return notation.format(value);
}

function groupLabel(group) {
  if (group === null) return "Нет значения";
  if (group === "") return "Пустая строка";
  if (typeof group === "number") return formatNumber(group);
  return typeof group === "object" ? JSON.stringify(group) : String(group);
}

function renderTable(items, params) {
  const table = el("table", { class: "f10-table", "aria-labelledby": "f10-result-title" },
    el("thead", {}, el("tr", {},
      el("th", { scope: "col" }, params.group_by === undefined ? "Группа" : columnLabel(params.group_by)),
      el("th", { scope: "col" }, functions[params.func].label))),
    el("tbody", {}, items.map(({ group, value }) => el("tr", {},
      el("th", { scope: "row" }, groupLabel(group)),
      el("td", {}, value === null
        ? el("span", { "aria-label": "Значение отсутствует" }, "—")
        : el("span", { title: String(value) }, formatNumber(value)))))),
  );
  return el("div", { class: "f10-scroll", role: "region", "aria-labelledby": "f10-result-title", tabindex: 0 }, table);
}

const option = (value, label) => el("option", { value }, label);
const field = (label, input, className = "f10-field") =>
  el("div", { class: className }, el("label", { for: input.id }, label), input);
const quantity = (count, forms) => `${integer.format(count)} ${forms[plural.select(count)]}`;

let dispose;

export const view = {
  id: "aggregate",
  title: "Агрегация данных",
  group: "quality",
  order: 100,

  mount(root) {
    let active = true;
    let datasets = [];
    let dataset = null;
    let loadingDatasets = false;
    let calculating = false;
    let calculationFailed = false;
    let calculationId = 0;
    const pendingCalculations = new Map();
    dispose = () => { active = false; calculationId++; };

    const picker = el("select", { id: "f10-dataset", onchange: chooseDataset }, option("", "Выберите датасет"));
    const refresh = el("button", { class: "f10-button", type: "button", onclick: loadDatasets }, "Обновить список");
    const datasetsStatus = el("p", { class: "f10-note", role: "status", hidden: true });
    const datasetsError = el("p", { class: "f10-error", role: "alert", hidden: true });
    const uploadAction = el("div", { class: "f10-upload", hidden: true });
    const datasetCard = el("div", { class: "f10-card" }, el("label", { for: picker.id }, "Датасет"),
      el("div", { class: "f10-picker" }, picker, refresh), datasetsStatus, datasetsError, uploadAction);

    const group = el("select", { id: "f10-group", onchange: parametersChanged });
    const column = el("select", { id: "f10-column", required: true, onchange: parametersChanged });
    const func = el("select", { id: "f10-func", required: true, onchange: parametersChanged, "aria-describedby": "f10-description" },
      Object.entries(functions).map(([value, { label }]) => option(value, label)));
    const hint = el("p", { class: "f10-note", id: "f10-description" });
    const noColumns = el("p", { class: "f10-note", hidden: true }, "В датасете нет столбцов для агрегации.");
    const submit = el("button", { id: "f10-submit", type: "submit", class: "f10-button f10-primary" }, "Рассчитать");
    const fields = el("fieldset", { class: "f10-fields" },
      el("div", { class: "f10-grid" }, field("Группировка по столбцу", group, "f10-field f10-group"),
        field("Столбец для расчёта", column), field("Функция агрегации", func)), hint,
      el("div", { class: "f10-actions" }, submit));
    const form = el("form", { class: "f10-card", "aria-labelledby": "f10-form-title", hidden: true, onsubmit: calculate },
      el("h3", { id: "f10-form-title" }, "Параметры агрегации"), noColumns, fields);

    const count = el("span", { class: "f10-note f10-count", role: "status" });
    const summary = el("p", { class: "f10-note f10-summary", hidden: true });
    const resultStatus = el("p", { class: "f10-note", role: "status", hidden: true });
    const resultError = el("p", { class: "f10-error", role: "alert", hidden: true });
    const resultTable = el("div");
    const result = el("section", { class: "f10-card", "aria-labelledby": "f10-result-title", hidden: true },
      el("div", { class: "f10-result-heading" }, el("h3", { id: "f10-result-title" }, "Результат агрегации"), count),
      summary, resultStatus, resultError, resultTable);

    root.append(el("section", { class: "f10-screen", "aria-labelledby": "f10-title" },
      el("h2", { id: "f10-title" }, view.title),
      el("p", { class: "f10-description" }, "Группируйте данные и рассчитывайте сводные показатели."),
      demo ? el("p", { class: "f10-demo" }, "Демонстрационный режим. Расчёты выполняются на тестовых данных.") : null,
      datasetCard, form, result));

    function show(node, message = "") {
      node.textContent = message;
      node.hidden = !message;
    }

    function syncControls() {
      const hasColumns = Boolean(dataset?.columns.length);
      picker.disabled = loadingDatasets || !datasets.length;
      refresh.disabled = loadingDatasets;
      form.hidden = !dataset;
      noColumns.hidden = !dataset || hasColumns;
      fields.hidden = result.hidden = !hasColumns;
      fields.disabled = loadingDatasets;
      submit.disabled = calculating || column.value === "" || !Object.hasOwn(functions, func.value);
      submit.textContent = calculating ? "Рассчитываем…" : calculationFailed ? "Повторить расчёт" : "Рассчитать";
    }

    function selectedColumn(input) {
      return input.value === "" ? undefined : dataset?.columns[Number(input.value)];
    }

    function updateColumns(input, placeholder, selected) {
      const columns = dataset?.columns ?? [];
      input.replaceChildren(option("", placeholder), ...columns.map((name, index) => option(index, columnLabel(name))));
      const index = columns.indexOf(selected);
      input.value = index < 0 ? "" : String(index);
    }

    function clearResult(message) {
      result.removeAttribute("aria-busy");
      resultTable.replaceChildren();
      show(summary);
      show(count);
      show(resultError);
      show(resultStatus, message);
    }

    function parametersChanged() {
      calculationId++;
      calculating = false;
      calculationFailed = false;
      show(hint, functions[func.value]?.description);
      clearResult(column.value === "" ? "Выберите столбец для расчёта." : "Нажмите «Рассчитать», чтобы получить результат.");
      syncControls();
    }

    function datasetStatus() {
      if (!dataset) return "Выберите датасет, чтобы настроить агрегацию.";
      const rows = quantity(dataset.row_count, { one: "строка", few: "строки", many: "строк" });
      const columns = quantity(dataset.columns.length, { one: "столбец", few: "столбца", many: "столбцов" });
      return `${rows} · ${columns}`;
    }

    function setDataset(next) {
      dataset = next;
      updateColumns(group, "Без группировки");
      updateColumns(column, "Выберите столбец");
      func.value = "count";
      parametersChanged();
    }

    function chooseDataset() {
      if (loadingDatasets) return;
      setDataset(datasets.find(({ id }) => String(id) === picker.value) ?? null);
      show(datasetsStatus, datasetStatus());
    }

    async function loadDatasets() {
      if (!active || loadingDatasets) return;
      loadingDatasets = true;
      show(datasetsStatus, "Загружаем список датасетов…");
      show(datasetsError);
      uploadAction.hidden = true;
      syncControls();
      try {
        const data = await api.get(datasetsPath);
        if (!active) return;
        if (!validDatasets(data)) throw new ApiError("INVALID_RESPONSE", "Сервер вернул список датасетов в неожиданном формате.");
        datasets = data.items;
        const selected = datasets.find(({ id }) => id === dataset?.id);
        const removed = dataset !== null && !selected;
        picker.replaceChildren(option("", "Выберите датасет"), ...datasets.map(({ id, name }) => option(id, `${name} · #${id}`)));
        picker.value = selected?.id ?? "";
        if (selected) {
          const previousGroup = selectedColumn(group);
          const previousColumn = selectedColumn(column);
          dataset = selected;
          updateColumns(group, "Без группировки", previousGroup);
          updateColumns(column, "Выберите столбец", previousColumn);
          if (previousGroup !== selectedColumn(group) || previousColumn !== selectedColumn(column)) parametersChanged();
        } else if (removed) {
          setDataset(null);
        }

        if (!datasets.length) {
          show(datasetsStatus, "Загруженных датасетов пока нет.");
          const upload = document.querySelector('#nav a[data-id="upload"]');
          if (upload) {
            uploadAction.replaceChildren(el("a", { class: "f10-button", href: upload.getAttribute("href") }, "Загрузить датасет"));
            uploadAction.hidden = false;
          }
        } else {
          show(datasetsStatus, removed ? "Выбранный датасет больше недоступен. Выберите другой датасет." : datasetStatus());
        }
      } catch (error) {
        if (!active) return;
        show(datasetsStatus, dataset ? datasetStatus() : "");
        show(datasetsError, errorMessage(error, "datasets"));
      } finally {
        if (active) {
          loadingDatasets = false;
          syncControls();
        }
      }
    }

    async function calculate(event) {
      event.preventDefault();
      if (!active || !dataset || loadingDatasets || calculating) return;
      const name = selectedColumn(column);
      if (name === undefined || !Object.hasOwn(functions, func.value)) return;
      const params = { column: name, func: func.value };
      const groupBy = selectedColumn(group);
      if (groupBy !== undefined) params.group_by = groupBy;
      const datasetId = dataset.id;
      const request = ++calculationId;
      const isCurrent = () => active && request === calculationId && dataset?.id === datasetId;
      const restoreFocus = document.activeElement === submit;
      calculating = true;
      calculationFailed = false;
      clearResult("Выполняем расчёт…");
      result.setAttribute("aria-busy", "true");
      syncControls();

      let path = aggregatePath(datasetId);
      if (!demo) {
        // Общий клиент пропускает пустые значения. Здесь пустое имя — реальный столбец.
        const emptyNames = new URLSearchParams();
        for (const key of ["group_by", "column"]) {
          if (params[key] === "") emptyNames.set(key, "");
        }
        if (emptyNames.size) path += `?${emptyNames}`;
      }

      try {
        const key = JSON.stringify([datasetId, params]);
        if (!pendingCalculations.has(key)) {
          pendingCalculations.set(key, api.get(path, params).finally(() => pendingCalculations.delete(key)));
        }
        const data = await pendingCalculations.get(key);
        if (!isCurrent()) return;
        if (!validAggregate(data, params)) throw new ApiError("INVALID_RESPONSE", "Сервер вернул результат агрегации в неожиданном формате.");
        if (data.items.length) resultTable.replaceChildren(renderTable(data.items, params));
        const grouping = groupBy === undefined ? "Без группировки" : `Группировка: ${columnLabel(groupBy)}`;
        const { label } = functions[params.func];
        show(summary, `${label} · ${columnLabel(params.column)} · ${grouping}`);
        show(count, `Групп: ${integer.format(data.items.length)}`);
        show(resultStatus, data.items.length ? "" : "Нет данных для отображения");
      } catch (error) {
        if (!isCurrent()) return;
        calculationFailed = true;
        show(resultStatus);
        show(resultError, errorMessage(error, "aggregate"));
      } finally {
        if (isCurrent()) {
          calculating = false;
          result.removeAttribute("aria-busy");
          syncControls();
          if (restoreFocus && document.activeElement === document.body) submit.focus();
        }
      }
    }

    setDataset(null);
    loadDatasets();
  },

  unmount() {
    dispose?.();
    dispose = undefined;
  },
};
