import { api, ApiError, registerMock } from "./api.js";
import { el } from "./ui.js";

const ruleTypes = {
  not_null: "Обязательное значение",
  unique: "Уникальность",
  range: "Числовой диапазон",
  regex: "Регулярное выражение",
  allowed_values: "Допустимые значения",
  data_type: "Тип данных",
};
const dataTypes = ["int", "float", "string", "boolean", "date"];
const demo = new URLSearchParams(location.search).has("mock");
const prefix = demo ? "/f07-demo" : "";
const datasetsPath = `${prefix}/datasets`;
const rulesPath = (id) => `${datasetsPath}/${id}/rules`;
const rulePath = (id) => `${prefix}/validation-rules/${id}`;
const columnLabel = (name) => name === "" ? "(Без названия)" : name;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function validParams(type, params) {
  if (!isObject(params)) return false;
  switch (type) {
    case "not_null":
    case "unique": return true;
    case "range": return Number.isFinite(params.min) && Number.isFinite(params.max) && params.min <= params.max;
    case "regex": return typeof params.pattern === "string" && params.pattern !== "";
    case "allowed_values": return Array.isArray(params.values) && params.values.length > 0;
    case "data_type": return dataTypes.includes(params.type);
    default: return false;
  }
}

function validRule(rule, datasetId) {
  return Number.isSafeInteger(rule?.id) && rule.dataset_id === datasetId
    && typeof rule.column_name === "string" && Object.hasOwn(ruleTypes, rule.rule_type)
    && validParams(rule.rule_type, rule.params) && typeof rule.is_enabled === "boolean"
    && typeof rule.created_at === "string";
}

function validList(data, validateItem) {
  return Array.isArray(data?.items) && data.total === data.items.length
    && data.items.every(validateItem) && new Set(data.items.map(({ id }) => id)).size === data.total;
}

function updatePayload({ column_name, rule_type, params }, is_enabled) {
  return { column_name, rule_type, params, is_enabled };
}

if (demo) {
  const created_at = "2026-11-27T15:00:00Z";
  const datasets = [
    { id: 3, name: "Сотрудники", original_filename: "employees.csv", source_type: "csv", row_count: 1250,
      columns: ["id", "age", "email", "status", "salary"], has_cleaned: false, created_at },
    { id: 4, name: "Склады", original_filename: "warehouses.json", source_type: "json", row_count: 24,
      columns: ["warehouse_id", "city", "capacity"], has_cleaned: false, created_at },
  ];
  const rules = new Map([
    ["age", "range", { min: 18, max: 100 }, true],
    ["email", "not_null", {}, true],
    ["id", "unique", {}, true],
    ["salary", "data_type", { type: "float" }, false],
    ["email", "regex", { pattern: "^\\S+@\\S+$" }, true],
    ["status", "allowed_values", { values: ["active", "inactive"] }, false],
  ].map(([column_name, rule_type, params, is_enabled], index) => {
    const id = index + 1;
    return [id, { id, dataset_id: 3, column_name, rule_type, params, is_enabled, created_at }];
  }));
  let nextId = rules.size + 1;

  function checkBody(dataset, body, updating) {
    if (!isObject(body) || Object.keys(body).length !== (updating ? 4 : 3)
      || (updating && typeof body.is_enabled !== "boolean")
      || !validParams(body.rule_type, body.params)) {
      throw new ApiError("validation_error", "Проверьте тип правила и его параметры.", 400);
    }
    if (!dataset?.columns.includes(body.column_name)) {
      throw new ApiError("not_found", "Столбец не найден в датасете.", 404);
    }
  }

  function registerRule(id) {
    function findRule() {
      const rule = rules.get(id);
      if (!rule) throw new ApiError("not_found", "Правило не найдено.", 404);
      return rule;
    }
    registerMock("PUT", rulePath(id), ({ body }) => {
      const rule = findRule();
      checkBody(datasets.find(({ id }) => id === rule.dataset_id), body, true);
      const updated = { ...rule, ...structuredClone(updatePayload(body, body.is_enabled)) };
      rules.set(id, updated);
      return structuredClone(updated);
    });
    registerMock("DELETE", rulePath(id), () => {
      findRule();
      rules.delete(id);
      return { ok: true };
    });
  }

  registerMock("GET", datasetsPath, () => ({ items: structuredClone(datasets), total: datasets.length }));
  for (const dataset of datasets) {
    registerMock("GET", rulesPath(dataset.id), () => {
      const items = [...rules.values()].filter((rule) => rule.dataset_id === dataset.id);
      return { items: structuredClone(items), total: items.length };
    });
    registerMock("POST", rulesPath(dataset.id), ({ body }) => {
      checkBody(dataset, body, false);
      const id = nextId++;
      const rule = { ...structuredClone(body), id, dataset_id: dataset.id, is_enabled: true,
        created_at: new Date().toISOString() };
      rules.set(id, rule);
      registerRule(id);
      return structuredClone(rule);
    });
  }
  for (const id of rules.keys()) registerRule(id);
}

const option = (value, label) => el("option", { value }, label);
const button = (label, onclick, attrs = {}) => el("button", { type: "button", class: "f07-button", onclick, ...attrs }, label);

function apiMessage(error, resource, fallback) {
  if (!(error instanceof ApiError)) return fallback;
  if (error.code === "INVALID_RESPONSE") return error.message;
  if (error.code === "NETWORK") return "Нет связи с сервером. Проверьте подключение и повторите попытку.";
  if (error.status === 405 || error.status === 501 || (error.status === 404
    && (error.code === "HTTP_ERROR" || /^not found$/i.test(error.message.trim())))) {
    return resource === "datasets" ? "Маршрут списка датасетов недоступен. Проверьте подключение F4."
      : "Маршрут пользовательских правил недоступен. Проверьте подключение F7 на сервере.";
  }
  if ([400, 404].includes(error.status)) return `${fallback} ${error.message}`;
  if (error.status >= 500) return `${fallback} Сервер временно недоступен. Повторите попытку позже.`;
  return fallback;
}

function writeOutcomeUnknown(error) {
  return !(error instanceof ApiError && error.code !== "NETWORK"
    && error.status >= 400 && error.status < 500 && ![408, 499].includes(error.status));
}

const unknownWriteMessage = "Результат операции неизвестен. Сервер мог применить изменение. Обновите список правил и проверьте его перед повторной попыткой.";
// Запрос записи хранится до ответа. null отмечает неопределённый результат до успешного GET.
const unsettledWrites = new Map();

function field(label, input) {
  const error = el("span", { class: "f07-field-error", id: `${input.id}-error`, hidden: true });
  input.setAttribute("aria-describedby", error.id);
  return el("div", { class: "f07-field" }, el("label", { for: input.id }, label), input, error);
}

function textEditor(id, value, attrs = {}) {
  const input = el("textarea", { id, rows: 1, spellcheck: "false", ...attrs });
  input.value = value;
  // HTML нормализует переводы строк. Сохраняем исходное значение, пока текст не изменился.
  const initial = input.value;
  return { input, read: () => input.value === initial ? value : input.value };
}

function parameterText({ rule_type, params }) {
  switch (rule_type) {
    case "range": return `${params.min} — ${params.max}`;
    case "regex": return params.pattern;
    case "allowed_values": return params.values.map((value) => JSON.stringify(value)).join(", ");
    case "data_type": return params.type;
    default: return "—";
  }
}

function parameterCell(rule) {
  const text = parameterText(rule);
  const preview = el("code", { class: "f07-preview" }, text);
  return text.length > 24 || text.includes("\n")
    ? el("details", { class: "f07-details" }, el("summary", {}, preview), el("code", { class: "f07-full-value" }, text))
    : preview;
}

let dispose;

export const view = {
  id: "rules",
  title: "Пользовательские правила",
  group: "quality",
  order: 70,

  mount(root) {
    let active = true;
    let datasets = [];
    let dataset = null;
    let rules = [];
    let editingId = null;
    let dirty = false;
    let writing = false;
    let loadingDatasets = false;
    let loadingRules = false;
    let rulesCurrent = false;
    let datasetRequest = 0;
    let rulesRequest = 0;
    let valueId = 0;
    let readParams = () => ({});
    dispose = () => { active = false; datasetRequest++; rulesRequest++; };

    const picker = el("select", { id: "f07-dataset", onchange: chooseDataset }, option("", "Выберите датасет"));
    const refresh = button("Обновить список", loadDatasets);
    const datasetsStatus = el("p", { class: "f07-note", role: "status", hidden: true });
    const datasetsError = el("p", { class: "f07-error", role: "alert", hidden: true });
    const datasetsAction = el("div", { class: "f07-notice-action", hidden: true });
    const datasetCard = el("div", { class: "f07-card" },
      el("label", { for: picker.id }, "Датасет"), el("div", { class: "f07-picker" }, picker, refresh),
      datasetsStatus, datasetsError, datasetsAction);

    const column = el("select", { id: "f07-column", required: true });
    const type = el("select", { id: "f07-type", required: true, onchange: () => renderParams() },
      option("", "Выберите тип правила"), Object.entries(ruleTypes).map(([id, label]) => option(id, label)));
    const params = el("div", { class: "f07-grid" });
    const formTitle = el("h3", { id: "f07-form-title" });
    const formNote = el("p", { class: "f07-note", hidden: true });
    const formError = el("p", { class: "f07-error", role: "alert", hidden: true });
    const cancel = button("Отмена", cancelEdit, { hidden: true });
    const submit = el("button", { id: "f07-submit", type: "submit", class: "f07-button f07-primary" });
    const fields = el("fieldset", { class: "f07-fieldset" },
      el("div", { class: "f07-grid" }, field("Столбец", column), field("Тип правила", type)), params,
      formError, el("div", { class: "f07-form-actions" }, cancel, submit));
    const form = el("form", { class: "f07-card", "aria-labelledby": formTitle.id, novalidate: true, hidden: true,
      onsubmit: saveRule, oninput: changeDraft, onchange: changeDraft }, formTitle, formNote, fields);

    const listTitle = el("h3", { id: "f07-list-title", tabindex: -1 }, "Созданные правила");
    const count = el("span", { class: "f07-count" });
    const rulesStatus = el("p", { class: "f07-note", role: "status", hidden: true });
    const rulesError = el("p", { class: "f07-error", role: "alert", hidden: true });
    const retryRules = button("Обновить список правил", () => loadRules(), { hidden: true });
    const rows = el("tbody");
    const table = el("table", { class: "f07-table", "aria-labelledby": listTitle.id },
      el("thead", {}, el("tr", {}, ["Столбец", "Правило", "Параметры", "Статус", "Действия"]
        .map((label) => el("th", { scope: "col" }, label)))), rows);
    const scroller = el("div", { class: "f07-scroll", role: "region", "aria-labelledby": listTitle.id, tabindex: 0 }, table);
    const list = el("section", { class: "f07-card", "aria-labelledby": listTitle.id, hidden: true },
      el("div", { class: "f07-list-heading" }, listTitle, count), rulesStatus, rulesError, retryRules, scroller);
    const operation = el("p", { class: "f07-operation", role: "status", hidden: true });
    const actionError = el("p", { class: "f07-error", role: "alert", hidden: true });

    root.append(el("section", { class: "f07-screen", "aria-labelledby": "f07-title" },
      el("h2", { id: "f07-title" }, view.title),
      el("p", { class: "f07-description" }, "Настраивайте правила проверки качества данных для столбцов датасета."),
      demo ? el("p", { class: "f07-demo" }, "Демонстрационный режим. Изменения сохраняются до перезагрузки страницы.") : null,
      datasetCard, form, operation, actionError, list));

    function show(node, message = "") {
      node.textContent = message;
      node.hidden = !message;
    }

    function fieldError(input, message = "") {
      show(form.querySelector(`#${input.id}-error`), message);
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }

    function changeDraft(event) {
      dirty = true;
      if (event.target.hasAttribute("aria-invalid")) fieldError(event.target);
      show(formError);
    }

    function canWriteRule(ruleId) {
      return active && !writing && !loadingDatasets && !loadingRules && dataset !== null
        && !unsettledWrites.has(dataset.id) && (ruleId === null || rulesCurrent);
    }

    function syncControls() {
      picker.disabled = loadingDatasets || writing || !datasets.length;
      refresh.disabled = loadingDatasets || writing;
      fields.disabled = writing || loadingDatasets || !dataset?.columns.length;
      submit.disabled = !canWriteRule(editingId);
      retryRules.hidden = rulesError.hidden && unsettledWrites.get(dataset?.id) !== null;
      retryRules.disabled = loadingRules || loadingDatasets || writing;
      const disableRowActions = !rulesCurrent || !canWriteRule(null);
      for (const action of rows.querySelectorAll("button")) {
        action.disabled = disableRowActions;
      }
    }

    function updateColumns(selected) {
      const columns = dataset?.columns ?? [];
      column.replaceChildren(option("", "Выберите столбец"),
        ...columns.map((name, index) => option(index, columnLabel(name))));
      const index = columns.indexOf(selected);
      column.value = index < 0 ? "" : String(index);
      show(formNote, dataset && !columns.length ? "В датасете нет столбцов для настройки правил." : "");
    }

    function resetForm(rule) {
      editingId = rule?.id ?? null;
      dirty = false;
      formTitle.textContent = rule ? "Редактирование правила" : "Создание правила";
      submit.textContent = rule ? "Сохранить изменения" : "Создать правило";
      cancel.hidden = !rule;
      updateColumns(rule?.column_name);
      type.value = rule?.rule_type ?? "";
      fieldError(column);
      fieldError(type);
      show(formError);
      renderParams(rule?.params);
    }

    function renderParams(values = {}) {
      params.replaceChildren();
      readParams = () => ({});
      switch (type.value) {
        case "range": {
          const numberInput = (id, value) => el("input", { id, type: "number", step: "any", required: true, value });
          const min = numberInput("f07-min", values.min);
          const max = numberInput("f07-max", values.max);
          params.append(field("Минимальное значение", min), field("Максимальное значение", max));
          readParams = (report) => {
            for (const input of [min, max]) {
              if (!Number.isFinite(input.valueAsNumber)) report(input, "Введите конечное число.");
            }
            if (min.valueAsNumber > max.valueAsNumber) report(max, "Максимум должен быть не меньше минимума.");
            return { min: min.valueAsNumber, max: max.valueAsNumber };
          };
          break;
        }
        case "regex": {
          const { input, read } = textEditor("f07-pattern", values.pattern ?? "", { required: true });
          params.append(field("Шаблон регулярного выражения", input));
          readParams = (report) => {
            const pattern = read();
            if (!pattern) report(input, "Введите шаблон регулярного выражения.");
            return { pattern };
          };
          break;
        }
        case "allowed_values":
          renderValues(values.values ?? []);
          break;
        case "data_type": {
          const select = el("select", { id: "f07-data-type", required: true },
            option("", "Выберите тип данных"), dataTypes.map((name) => option(name, name)));
          select.value = values.type ?? "";
          params.append(field("Тип данных", select));
          readParams = (report) => {
            if (!dataTypes.includes(select.value)) report(select, "Выберите тип данных.");
            return { type: select.value };
          };
          break;
        }
      }
      params.hidden = !params.childElementCount;
    }

    function renderValues(initialValues) {
      const entries = [];
      const entriesList = el("div", { class: "f07-value-list" });
      const entriesError = el("p", { id: "f07-add-value-error", class: "f07-field-error", hidden: true });
      const add = button("Добавить значение", () => {
        appendValue("").focus();
        fieldError(add);
        dirty = true;
        show(formError);
      }, { id: "f07-add-value", "aria-describedby": entriesError.id });
      params.append(el("fieldset", { class: "f07-values" }, el("legend", {}, "Допустимые значения"),
        el("p", { class: "f07-note" }, "Пустая строка и пробелы сохраняются. Для чисел, объектов и других типов выберите JSON."),
        entriesList, add, entriesError));

      function appendValue(value) {
        const id = `f07-value-${++valueId}`;
        const isText = typeof value === "string";
        const { input, read } = textEditor(id, isText ? value : JSON.stringify(value));
        const mode = el("select", { "aria-label": "Формат значения" }, option("text", "Строка"), option("json", "JSON"));
        mode.value = isText ? "text" : "json";
        mode.addEventListener("change", () => fieldError(input));
        const entry = { input, read, mode };
        const remove = button("Убрать", () => {
          const index = entries.indexOf(entry);
          entries.splice(index, 1);
          row.remove();
          (entries[index]?.input ?? entries.at(-1)?.input ?? add).focus();
          dirty = true;
          show(formError);
        }, { "aria-label": "Убрать допустимое значение" });
        const row = el("div", { class: "f07-value-row" }, field("Значение", input), mode, remove);
        entries.push(entry);
        entriesList.append(row);
        return input;
      }

      for (const value of initialValues) appendValue(value);
      readParams = (report) => {
        if (!entries.length) report(add, "Добавьте хотя бы одно значение.");
        const values = entries.map(({ input, read, mode }) => {
          const value = read();
          if (mode.value === "text") return value;
          try {
            return JSON.parse(value, (_, item) => {
              if (typeof item === "number" && !Number.isFinite(item)) throw new SyntaxError();
              return item;
            });
          } catch {
            report(input, "Введите корректное JSON-значение с конечными числами.");
            return null;
          }
        });
        return { values };
      };
    }

    function discardDraft() {
      return !dirty || window.confirm("В форме есть несохранённые изменения. Сбросить их?");
    }

    function chooseDataset() {
      if (writing || loadingDatasets || !discardDraft()) {
        picker.value = dataset?.id ?? "";
        return;
      }
      selectDataset(datasets.find(({ id }) => String(id) === picker.value) ?? null);
      show(datasetsStatus, dataset ? "" : "Выберите датасет, чтобы настроить правила.");
    }

    function selectDataset(next) {
      dataset = next;
      rulesRequest++;
      loadingRules = false;
      rulesCurrent = false;
      table.removeAttribute("aria-busy");
      rules = [];
      show(operation);
      show(actionError, unsettledWrites.get(dataset?.id) === null ? unknownWriteMessage : "");
      showRuleNotice();
      form.hidden = list.hidden = !dataset;
      resetForm();
      renderRules(false);
      if (dataset) loadRules();
    }

    async function loadDatasets() {
      if (writing || loadingDatasets) return;
      const request = ++datasetRequest;
      loadingDatasets = true;
      show(datasetsStatus, "Загружаем список датасетов…");
      show(datasetsError);
      datasetsAction.hidden = true;
      syncControls();
      try {
        const data = await api.get(datasetsPath);
        if (!active || request !== datasetRequest) return;
        if (!validList(data, (item) => Number.isSafeInteger(item?.id) && typeof item.name === "string"
          && Array.isArray(item.columns) && item.columns.every((name) => typeof name === "string"))) {
          throw new ApiError("INVALID_RESPONSE", "Сервер вернул список датасетов в неожиданном формате.");
        }
        datasets = data.items;
        const selected = datasets.find(({ id }) => id === dataset?.id);
        picker.replaceChildren(option("", "Выберите датасет"), ...datasets.map(({ id, name }) => option(id, `${name} · #${id}`)));
        picker.value = selected?.id ?? "";
        const removed = dataset && !selected;
        if (selected) {
          const selectedColumn = column.value === "" ? undefined : dataset.columns[Number(column.value)];
          dataset = selected;
          updateColumns(selectedColumn);
          loadRules();
        } else if (removed) {
          selectDataset(null);
        }

        if (!datasets.length) {
          show(datasetsStatus, "Загруженных датасетов пока нет.");
          const upload = document.querySelector('#nav a[data-id="upload"]');
          if (upload) {
            datasetsAction.replaceChildren(el("a", { class: "f07-button", href: upload.getAttribute("href") }, "Загрузить датасет"));
            datasetsAction.hidden = false;
          }
        } else {
          show(datasetsStatus, removed ? "Выбранный датасет больше недоступен. Выберите другой датасет."
            : selected ? "" : "Выберите датасет, чтобы настроить правила.");
        }
      } catch (error) {
        if (!active || request !== datasetRequest) return;
        show(datasetsStatus);
        show(datasetsError, apiMessage(error, "datasets", "Не удалось получить список датасетов."));
      } finally {
        if (active && request === datasetRequest) {
          loadingDatasets = false;
          syncControls();
        }
      }
    }

    function showRuleNotice(message = "", error = "") {
      show(rulesStatus, message);
      show(rulesError, error);
    }

    async function loadRules(afterWrite = false) {
      if (!dataset || (writing && !afterWrite)) return;
      const datasetId = dataset.id;
      const request = ++rulesRequest;
      const isCurrentRequest = () => active && request === rulesRequest && dataset?.id === datasetId;
      loadingRules = true;
      rulesCurrent = false;
      table.setAttribute("aria-busy", "true");
      showRuleNotice("Загружаем правила…");
      syncControls();
      try {
        const pendingWrite = unsettledWrites.get(datasetId);
        if (pendingWrite) await pendingWrite.catch(() => {});
        if (!isCurrentRequest()) return;
        if (unsettledWrites.get(datasetId) === null) show(actionError, unknownWriteMessage);
        const data = await api.get(rulesPath(datasetId));
        if (!isCurrentRequest()) return;
        if (!validList(data, (rule) => validRule(rule, datasetId))) {
          throw new ApiError("INVALID_RESPONSE", "Сервер вернул список правил в неожиданном формате.");
        }
        rules = data.items;
        renderRules();
        showRuleNotice(rules.length ? "" : "Для этого датасета пока не создано ни одного правила");
        if (unsettledWrites.get(datasetId) === null) {
          unsettledWrites.delete(datasetId);
          show(actionError, "Список правил обновлён. Проверьте, применилось ли изменение, прежде чем повторять операцию.");
        }
        rulesCurrent = true;
      } catch (error) {
        if (!isCurrentRequest()) return;
        const fallback = afterWrite ? "Не удалось обновить список после операции." : "Не удалось получить список правил.";
        showRuleNotice("", `${apiMessage(error, "rules", fallback)} Список правил неактуален.`);
      } finally {
        if (isCurrentRequest()) {
          table.removeAttribute("aria-busy");
          loadingRules = false;
          syncControls();
        }
      }
    }

    function renderRules(knownTotal = true) {
      rows.replaceChildren(...rules.map((rule) => {
        const name = columnLabel(rule.column_name);
        const label = `${ruleTypes[rule.rule_type]} для столбца ${name}`;
        const toggle = button(el("span", { class: "f07-switch-track", "aria-hidden": "true" }),
          () => toggleRule(rule), { id: `f07-toggle-${rule.id}`, class: "f07-switch", role: "switch",
            "aria-label": label, "aria-checked": String(rule.is_enabled) });
        return el("tr", {}, el("th", { scope: "row" }, name),
          el("td", {}, el("span", { class: "f07-rule-type" }, ruleTypes[rule.rule_type])),
          el("td", {}, parameterCell(rule)),
          el("td", {}, el("div", { class: "f07-rule-status" }, toggle,
            el("span", { "aria-hidden": "true" }, rule.is_enabled ? "Включено" : "Отключено"))),
          el("td", {}, el("div", { class: "f07-row-actions" },
            button("Изменить", () => editRule(rule), { id: `f07-edit-${rule.id}`, class: "f07-row-button",
              "aria-label": `Изменить правило «${label}»` }),
            button("Удалить", () => deleteRule(rule), { id: `f07-delete-${rule.id}`, class: "f07-row-button f07-danger",
              "aria-label": `Удалить правило «${label}»` }))));
      }));
      scroller.hidden = !rules.length;
      count.textContent = knownTotal ? `Всего: ${rules.length}` : "";
      syncControls();
    }

    function editRule(rule) {
      if (!canWriteRule(rule.id)) return;
      if (editingId !== rule.id) {
        if (!discardDraft()) return;
        resetForm(rule);
      }
      column.focus();
    }

    function cancelEdit() {
      if (writing) return;
      const target = rows.querySelector(`#f07-edit-${editingId}`);
      resetForm();
      syncControls();
      (target && !target.disabled ? target : column).focus();
    }

    function saveRule(event) {
      event.preventDefault();
      if (!canWriteRule(editingId) || !dataset.columns.length) return;
      let firstError;
      const report = (input, message) => {
        fieldError(input, message);
        firstError ??= input;
      };
      for (const input of form.querySelectorAll('[aria-invalid="true"]')) fieldError(input);
      show(formError);
      const column_name = column.value === "" ? undefined : dataset.columns[Number(column.value)];
      const rule_type = type.value;
      if (column_name === undefined) report(column, "Выберите столбец.");
      if (!Object.hasOwn(ruleTypes, rule_type)) report(type, "Выберите тип правила.");
      const params = readParams(report);
      if (firstError) {
        firstError.focus();
        return;
      }
      const payload = { column_name, rule_type, params };
      const ruleId = editingId;
      const datasetId = dataset.id;
      const rule = rules.find(({ id }) => id === ruleId);
      if (ruleId !== null && !rule) {
        show(formError, "Правило больше недоступно. Отмените редактирование и обновите список правил.");
        return;
      }
      writeRule({ datasetId, ruleId, errorNode: formError, focus: submit.id,
        send: () => rule ? api.put(rulePath(ruleId), updatePayload(payload, rule.is_enabled))
          : api.post(rulesPath(datasetId), payload),
        progress: "Сохраняем правило…", success: rule ? "Правило обновлено." : "Правило создано.",
        failure: "Не удалось сохранить правило.", reset: true });
    }

    function toggleRule(rule) {
      if (!canWriteRule(rule.id)) return;
      const enabled = !rule.is_enabled;
      writeRule({ datasetId: rule.dataset_id, ruleId: rule.id, errorNode: actionError, focus: `f07-toggle-${rule.id}`,
        send: () => api.put(rulePath(rule.id), updatePayload(rule, enabled)),
        progress: "Обновляем статус правила…", success: enabled ? "Правило включено." : "Правило отключено.",
        failure: "Не удалось обновить статус правила." });
    }

    function deleteRule(rule) {
      if (!canWriteRule(rule.id)) return;
      const draftWarning = editingId === rule.id && dirty ? " Несохранённые изменения формы будут сброшены." : "";
      if (!window.confirm(`Удалить правило для столбца «${columnLabel(rule.column_name)}»? Это действие нельзя отменить.${draftWarning}`)) return;
      writeRule({ datasetId: rule.dataset_id, ruleId: rule.id, errorNode: actionError, focus: `f07-delete-${rule.id}`,
        send: () => api.del(rulePath(rule.id)), progress: "Удаляем правило…", success: "Правило удалено.",
        failure: "Не удалось удалить правило.", deleting: true, reset: editingId === rule.id });
    }

    async function writeRule({ datasetId, ruleId, send, progress, success, failure, errorNode, focus, deleting, reset }) {
      if (!canWriteRule(ruleId) || dataset.id !== datasetId) return;
      const restoreFocus = form.contains(document.activeElement) && errorNode === formError
        || document.activeElement?.id === focus;
      writing = true;
      operation.classList.remove("f07-operation-success");
      show(operation, progress);
      show(actionError);
      show(errorNode);
      const request = Promise.resolve().then(send);
      unsettledWrites.set(datasetId, request);
      syncControls();
      try {
        const result = await request;
        if (deleting ? result?.ok !== true : !validRule(result, datasetId) || (ruleId !== null && result.id !== ruleId)) {
          throw new ApiError("INVALID_RESPONSE", "Сервер вернул неожиданный ответ.");
        }
        unsettledWrites.delete(datasetId);
        if (!active || dataset?.id !== datasetId) return;
        if (deleting) rules = rules.filter(({ id }) => id !== ruleId);
        else if (ruleId === null) rules = [...rules.filter(({ id }) => id !== result.id), result];
        else rules = rules.map((rule) => rule.id === ruleId ? result : rule);
        if (reset) resetForm();
        renderRules();
        operation.classList.add("f07-operation-success");
        show(operation, success);
        await loadRules(true);
      } catch (error) {
        const unknown = writeOutcomeUnknown(error);
        if (unknown) unsettledWrites.set(datasetId, null);
        else unsettledWrites.delete(datasetId);
        if (!active || dataset?.id !== datasetId) return;
        show(operation);
        if (unknown) {
          rulesCurrent = false;
          show(actionError, unknownWriteMessage);
        } else {
          show(errorNode, apiMessage(error, "rules", failure));
        }
      } finally {
        if (active && dataset?.id === datasetId) {
          writing = false;
          syncControls();
          if (restoreFocus && document.activeElement === document.body) {
            const target = document.getElementById(focus);
            const fallback = retryRules.hidden ? listTitle : retryRules;
            (target && !target.matches(":disabled") ? target : fallback).focus();
          }
        }
      }
    }

    loadDatasets();
  },

  unmount() {
    dispose?.();
    dispose = undefined;
  },
};
