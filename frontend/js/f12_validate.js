import { api, ApiError, registerMock } from "./api.js";
import { el } from "./ui.js";

const issueTypes = {
  missing_value: { label: "Пропуск", plural: "Пропуски", key: "missing_values" },
  duplicate: { label: "Дубликат", plural: "Дубликаты", key: "duplicates" },
  inconsistent_value: { label: "Несоответствие", plural: "Несоответствия", key: "inconsistent_values" },
  rule_violation: { label: "Нарушение правила", plural: "Нарушения правил", key: "rule_violations" },
};
const categories = Object.entries(issueTypes);
const pageSizes = [25, 50, 100];
const defaultPageSize = 50;
const issueLimit = 10000;
const number = new Intl.NumberFormat("ru-RU");
const plural = new Intl.PluralRules("ru-RU");
const demo = new URLSearchParams(location.search).has("mock");
const prefix = demo ? "/f12-demo" : "";
const datasetsPath = `${prefix}/datasets`;
const startPath = (id) => `${datasetsPath}/${id}/validate`;
const runPath = (id) => `${prefix}/validation-runs/${id}`;
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isId = (value) => isCount(value) && value > 0;

if (demo) {
  const examples = [
    [12, "email", "missing_value", null, "Отсутствует значение"],
    [24, "age", "missing_value", null, "Отсутствует значение"],
    [35, "city", "missing_value", null, "Отсутствует значение"],
    [42, null, "duplicate", null, "Дубликат строки"],
    [43, null, "duplicate", null, "Дубликат строки"],
    [57, "salary", "inconsistent_value", "abc", "Некорректное числовое значение"],
    [65, "age", "inconsistent_value", -10, "Несогласованное значение"],
    [87, "age", "rule_violation", 150, "Нарушение числового диапазона"],
  ];
  const issue = ([row_index, column_name, issue_type, value, message]) => ({ row_index, column_name, issue_type, value, message });
  const templates = [
    ["email", "missing_value", "", "Пустая строка в обязательном поле"],
    [null, "duplicate", null, "Дубликат строки"],
    ["salary", "inconsistent_value", false, "Ожидалось числовое значение"],
    ["age", "rule_violation", 0, "Нарушение числового диапазона"],
  ];
  const makeIssues = (count) => Array.from({ length: count }, (_, index) => issue([index, ...templates[index % templates.length]]));
  const summarize = (count) => Object.fromEntries(categories.map(([, { key }], index) =>
    [key, Math.floor(count / categories.length) + Number(index < count % categories.length)]));
  const fixtures = [
    { id: 123, name: "Сотрудники", rows: 1200, columns: ["id", "age", "email", "city", "salary"],
      issues: examples.map(issue), total: 8, summary: { missing_values: 3, duplicates: 2, inconsistent_values: 2, rule_violations: 1 } },
    { id: 124, name: "Справочник без проблем", rows: 64, columns: ["id", "name", "city"],
      issues: [], total: 0, summary: summarize(0) },
    { id: 125, name: "Большой отчёт", rows: 2400, columns: ["id", "age", "email", "salary"],
      issues: makeIssues(137), total: 137, summary: summarize(137) },
    { id: 126, name: "Отчёт с ограничением", rows: 50000, columns: ["id", "age", "email", "salary"],
      issues: makeIssues(issueLimit), total: 15432, summary: summarize(15432) },
  ];
  let nextRunId = 15;

  const items = fixtures.map(({ id, name, rows, columns, issues, total, summary }) => {
    registerMock("POST", startPath(id), async () => {
      const run_id = nextRunId++;
      const report = { run_id, status: "completed", total_rows: rows, issues_count: total, summary };
      registerMock("GET", runPath(run_id), () => report);
      registerMock("GET", `${runPath(run_id)}/issues`, ({ params: { page = 1, page_size = defaultPageSize, issue_type } }) => {
        if (!isId(page) || !pageSizes.includes(page_size) || (issue_type !== undefined && !Object.hasOwn(issueTypes, issue_type))) {
          throw new ApiError("validation_error", "Некорректные параметры списка проблем.", 400);
        }
        const matching = issue_type === undefined ? issues : issues.filter((item) => item.issue_type === issue_type);
        const start = (page - 1) * page_size;
        return { items: matching.slice(start, start + page_size), total: matching.length, page, page_size };
      });
      await new Promise((resolve) => setTimeout(resolve, 450));
      return report;
    });
    return { id, name, row_count: rows, columns, original_filename: `f12-${id}.json`,
      source_type: "json", has_cleaned: false, created_at: "2026-11-27T15:00:00Z" };
  });
  registerMock("GET", datasetsPath, () => ({ items, total: items.length }));
}

function validDatasets(data) {
  return Array.isArray(data?.items) && data.total === data.items.length
    && data.items.every((item) => isId(item?.id) && typeof item.name === "string" && isCount(item.row_count)
      && Array.isArray(item.columns) && item.columns.every((column) => typeof column === "string"))
    && new Set(data.items.map(({ id }) => id)).size === data.total;
}

function validReport(data, runId) {
  return data?.run_id === runId && data.status === "completed" && isCount(data.total_rows) && isCount(data.issues_count)
    && categories.every(([, { key }]) => {
      const count = data.summary?.[key];
      return isCount(count) && (data.issues_count > 0 || count === 0);
    });
}

function expectedPageLength(total, { page, page_size }) {
  return Math.min(page_size, Math.max(0, total - (page - 1) * page_size));
}

function validIssues(data, params) {
  if (!Array.isArray(data?.items) || !isCount(data.total) || data.total > issueLimit
    || data.page !== params.page || data.page_size !== params.page_size) return false;
  return data.items.length <= expectedPageLength(data.total, params) && data.items.every((item) => isCount(item?.row_index)
    && (item.column_name === null || typeof item.column_name === "string") && Object.hasOwn(issueTypes, item.issue_type)
    && (params.issue_type === undefined || item.issue_type === params.issue_type)
    && Object.hasOwn(item, "value") && typeof item.message === "string");
}

const failures = {
  datasets: "Не удалось получить список датасетов.",
  start: "Сервер отклонил запуск проверки.",
  summary: "Не удалось получить сводку проверки.",
  issues: "Не удалось получить список проблем.",
};

function errorMessage(error, resource) {
  const fallback = failures[resource];
  if (!(error instanceof ApiError)) return fallback;
  if (error.code === "INVALID_RESPONSE" || error.code === "UNKNOWN_STATUS") return error.message;
  if (error.code === "NETWORK") return `${fallback} Нет связи с сервером. Повторите запрос.`;
  if ([405, 501].includes(error.status) || (error.status === 404
    && (error.code === "HTTP_ERROR" || /^not found$/i.test(error.message.trim())))) {
    return resource === "datasets" ? "Маршрут списка датасетов недоступен. Проверьте подключение F4."
      : "Маршрут проверки качества недоступен. Проверьте подключение F12 на сервере.";
  }
  if (error.status === 404 && resource !== "datasets") {
    return resource === "start" ? "Датасет не найден. Обновите список датасетов."
      : "Запуск проверки не найден.";
  }
  if (error.status === 400 && resource === "issues") return `${fallback} Проверьте фильтр и параметры страницы.`;
  if (error.status >= 500) return `${fallback} Сервер временно недоступен.`;
  return fallback;
}

// Запуск принадлежит датасету. Состояние остаётся доступным при возврате на экран в той же вкладке.
const attempts = new Map();
const pendingReads = new Map();

function getShared(path, params) {
  const key = JSON.stringify([path, params]);
  if (!pendingReads.has(key)) {
    pendingReads.set(key, api.get(path, params).finally(() => pendingReads.delete(key)));
  }
  return pendingReads.get(key);
}

function startRun(datasetId) {
  const attempt = { runId: null, report: null, error: null, uncertain: false };
  attempts.set(datasetId, attempt);
  attempt.task = Promise.resolve().then(async () => {
    try {
      const data = await api.post(startPath(datasetId));
      if (!isId(data?.run_id)) throw new ApiError("INVALID_RESPONSE", "Ответ сервера не содержит корректного ID запуска.");
      attempt.runId = data.run_id;
      if (validReport(data, attempt.runId)) attempt.report = data;
    } catch (error) {
      attempt.error = error;
      attempt.uncertain = !(error instanceof ApiError && error.code !== "NETWORK"
        && (error.status === 501 || (error.status >= 400 && error.status < 500 && ![408, 499].includes(error.status))));
    } finally {
      attempt.task = null;
    }
  });
  return attempt;
}

const option = (value, label) => el("option", { value }, label);
const button = (label, onclick, attrs = {}) => el("button", { class: "f12-button", type: "button", onclick, ...attrs }, label);
const quantity = (count, forms) => `${number.format(count)} ${forms[plural.select(count)]}`;

function problemText(text, className = "f12-text") {
  const content = el("span", { class: className }, text);
  if (text.length <= 60 && !/[\r\n]/.test(text)) return content;
  const firstLine = text.split(/\r\n?|\n/, 1)[0];
  return el("details", { class: "f12-details" }, el("summary", {}, `${firstLine.slice(0, 60)}…`), content);
}

function problemRow(item) {
  const { row_index, column_name, issue_type, value, message } = item;
  const text = value === "" ? '""' : value !== null && typeof value === "object" ? JSON.stringify(value) : String(value);
  return el("tr", {}, el("th", { scope: "row" }, number.format(row_index)),
    el("td", {}, column_name ? problemText(column_name) : el("span", { title: "Столбец не указан", class: "f12-muted" }, "—")),
    el("td", {}, el("span", { class: "f12-issue-type" }, issueTypes[issue_type].label)),
    el("td", {}, problemText(text, "f12-value")), el("td", {}, problemText(message)));
}

let dispose;

export const view = {
  id: "validate",
  title: "Проверка качества данных",
  group: "quality",
  order: 120,

  mount(root) {
    let active = true;
    let datasets = [];
    let dataset = null;
    let datasetsLoading = false;
    let attempt;
    let report = null;
    let context = 0;
    let summaryLoading = false;
    let issuesLoading = false;
    let issuesRequest = 0;
    let latestUnfilteredRequest = 0;
    let page = 1;
    let total = null;
    let unfilteredTotal = null;
    dispose = () => { active = false; context++; };

    const picker = el("select", { id: "f12-dataset", onchange: chooseDataset }, option("", "Выберите датасет"));
    const refresh = button("Обновить список", loadDatasets);
    const datasetStatus = el("p", { class: "f12-note", role: "status", hidden: true });
    const datasetError = el("p", { class: "f12-error", role: "alert", hidden: true });
    const uploadAction = el("div", { class: "f12-action", hidden: true });
    const start = button("Запустить проверку", launch, { id: "f12-start", class: "f12-button f12-primary" });
    const controls = el("div", { class: "f12-card" }, el("label", { for: picker.id }, "Датасет"),
      el("div", { class: "f12-picker" }, picker, refresh), datasetStatus, datasetError, uploadAction,
      el("p", { class: "f12-note" }, "Проверяются пропуски, дубликаты, несоответствия и активные пользовательские правила."),
      el("div", { class: "f12-launch" }, start));

    const progress = el("p", { class: "f12-progress", role: "status", hidden: true },
      el("span", { class: "f12-spinner", "aria-hidden": "true" }), "Выполняется проверка…");
    const launchError = el("p", { class: "f12-error", role: "alert", hidden: true });
    const runState = el("p", { class: "f12-run-state", role: "status" });
    const runLabel = el("span", { class: "f12-note" });
    const summaryStatus = el("p", { class: "f12-note", role: "status", hidden: true });
    const summaryError = el("p", { class: "f12-error", role: "alert", hidden: true });
    const retrySummary = button("Повторить запрос сводки", loadSummary, { hidden: true });
    const metricValues = new Map();
    const metric = (label, key, primary = false) => {
      const value = el("dd", { id: `f12-metric-${key}` });
      metricValues.set(key, value);
      return el("div", { class: primary ? "f12-card f12-metric f12-primary-metric" : "f12-card f12-metric" },
        el("dt", {}, label), value);
    };
    const metrics = el("dl", { class: "f12-metrics" }, metric("Проверено строк", "total_rows", true),
      metric("Найдено проблем", "issues_count", true), categories.map(([, { plural: title, key }]) => metric(title, key)));
    const limitNotice = el("p", { class: "f12-warning", role: "status", hidden: true });

    const filter = el("select", { id: "f12-filter", "aria-label": "Тип проблемы", onchange: changeFilter },
      option("", "Все типы проблем"), categories.map(([type, { plural: title }]) => option(type, title)));
    const found = el("span", { class: "f12-note", role: "status" });
    const issuesStatus = el("p", { class: "f12-note", role: "status", hidden: true });
    const issuesError = el("p", { class: "f12-error", role: "alert", hidden: true });
    const retryIssues = button("Повторить загрузку проблем", () => loadIssues(), { hidden: true });
    const rows = el("tbody");
    const headings = ["Индекс строки", "Столбец", "Тип проблемы", "Значение", "Описание"];
    const table = el("table", { class: "f12-table", "aria-labelledby": "f12-issues-title" },
      el("thead", {}, el("tr", {}, headings.map((heading) => el("th", { scope: "col" }, heading)))), rows);
    const scroller = el("div", { class: "f12-scroll", role: "region", "aria-label": "Таблица обнаруженных проблем", tabindex: 0 }, table);
    const pageSize = el("select", { id: "f12-page-size", "aria-label": "Записей на странице", onchange: changePageSize },
      pageSizes.map((size) => option(size, `${size} на странице`)));
    const previous = button("Предыдущая", () => changePage(page - 1));
    const next = button("Следующая", () => changePage(page + 1));
    const pageLabel = el("span", { class: "f12-note" });
    const displayed = el("span", { class: "f12-note" });
    const pages = el("div", { class: "f12-pages" }, previous, pageLabel, next);
    const issues = el("section", { class: "f12-card", "aria-labelledby": "f12-issues-title" },
      el("h3", { id: "f12-issues-title" }, "Обнаруженные проблемы"),
      el("div", { class: "f12-filters" }, filter, found), issuesStatus, issuesError, retryIssues, scroller,
      el("div", { class: "f12-pagination" }, displayed, pages, pageSize));
    const output = el("section", { class: "f12-output", "aria-label": "Отчёт о проверке", hidden: true },
      el("div", { class: "f12-run-heading" }, runState, runLabel), summaryStatus, summaryError, retrySummary, metrics, limitNotice, issues);

    root.append(el("section", { class: "f12-screen", "aria-labelledby": "f12-title" },
      el("h2", { id: "f12-title" }, view.title),
      el("p", { class: "f12-description" }, "Запускайте проверки датасетов и анализируйте обнаруженные проблемы."),
      demo ? el("p", { class: "f12-demo" }, "Демонстрационный режим. Проверка выполняется на тестовых данных.") : null,
      controls, progress, launchError, output));

    function show(node, message = "") {
      node.textContent = message;
      node.hidden = !message;
    }

    function syncControls() {
      picker.disabled = datasetsLoading || !datasets.length;
      refresh.disabled = datasetsLoading;
      start.disabled = datasetsLoading || !dataset || Boolean(attempt?.task);
      start.textContent = attempt?.runId || attempt?.uncertain ? "Запустить новую проверку" : "Запустить проверку";
      progress.hidden = !attempt?.task;
      retrySummary.disabled = summaryLoading;
      retryIssues.disabled = issuesLoading;
    }

    function selectedStatus() {
      if (!dataset) return "Выберите датасет, чтобы запустить проверку.";
      const rowCount = quantity(dataset.row_count, { one: "строка", few: "строки", many: "строк" });
      const columns = quantity(dataset.columns.length, { one: "столбец", few: "столбца", many: "столбцов" });
      return `${rowCount} · ${columns}`;
    }

    function setDataset(selected) {
      if (dataset?.id === selected?.id) return;
      dataset = selected;
      openAttempt(attempts.get(dataset?.id));
    }

    function chooseDataset() {
      if (datasetsLoading) return;
      setDataset(datasets.find(({ id }) => String(id) === picker.value) ?? null);
      show(datasetStatus, selectedStatus());
    }

    async function loadDatasets() {
      if (!active || datasetsLoading) return;
      datasetsLoading = true;
      show(datasetStatus, "Загружаем список датасетов…");
      show(datasetError);
      uploadAction.hidden = true;
      syncControls();
      try {
        const data = await getShared(datasetsPath);
        if (!active) return;
        if (!validDatasets(data)) throw new ApiError("INVALID_RESPONSE", "Сервер вернул список датасетов в неожиданном формате.");
        datasets = data.items;
        const selected = datasets.find(({ id }) => id === dataset?.id);
        const removed = dataset && !selected;
        picker.replaceChildren(option("", "Выберите датасет"), ...datasets.map(({ id, name }) => option(id, `${name} · #${id}`)));
        picker.value = selected?.id ?? "";
        if (selected) dataset = selected;
        else if (removed) setDataset(null);
        if (!datasets.length) {
          show(datasetStatus, "Загруженных датасетов пока нет.");
          const upload = document.querySelector('#nav a[data-id="upload"]');
          if (upload) {
            uploadAction.replaceChildren(el("a", { class: "f12-button", href: upload.getAttribute("href") }, "Загрузить датасет"));
            uploadAction.hidden = false;
          }
        } else {
          show(datasetStatus, removed ? "Выбранный датасет больше недоступен. Выберите другой датасет." : selectedStatus());
        }
      } catch (error) {
        if (!active) return;
        show(datasetStatus, dataset ? selectedStatus() : "");
        show(datasetError, errorMessage(error, "datasets"));
      } finally {
        if (active) {
          datasetsLoading = false;
          syncControls();
        }
      }
    }

    function launch() {
      if (!active || !dataset || datasetsLoading) return;
      const current = attempts.get(dataset.id);
      if (current?.task) return;
      if ((current?.uncertain || (current?.runId && !current.report))
        && !window.confirm("Предыдущая проверка могла запуститься. Если продолжить, сервер может создать ещё один запуск. Запустить новую проверку?")) return;
      openAttempt(startRun(dataset.id), document.activeElement === start);
    }

    function openAttempt(selectedAttempt, restoreFocus = false) {
      const version = ++context;
      attempt = selectedAttempt;
      report = null;
      summaryLoading = issuesLoading = false;
      page = 1;
      total = unfilteredTotal = null;
      filter.value = "";
      pageSize.value = String(defaultPageSize);
      rows.replaceChildren();
      output.hidden = scroller.hidden = true;
      show(launchError);
      show(summaryStatus);
      show(summaryError);
      show(limitNotice);
      show(issuesStatus);
      show(issuesError);
      retrySummary.hidden = retryIssues.hidden = true;
      syncControls();

      function showAttempt() {
        if (!active || version !== context) return;
        syncControls();
        if (selectedAttempt?.runId) {
          report = selectedAttempt.report;
          renderReport();
          if (report) loadIssues();
          loadSummary();
        } else if (selectedAttempt?.uncertain) {
          const cause = selectedAttempt.error?.code === "NETWORK" ? "Связь с сервером прервалась. " : "";
          show(launchError, `${cause}Результат запуска неизвестен. Сервер мог запустить проверку. ID запуска неизвестен. API позволяет получить отчёт только по ID. Повторная проверка может создать новый запуск.`);
        } else if (selectedAttempt?.error) {
          show(launchError, errorMessage(selectedAttempt.error, "start"));
        }
        if (restoreFocus && document.activeElement === document.body) start.focus();
      }

      if (selectedAttempt?.task) selectedAttempt.task.then(showAttempt);
      else showAttempt();
    }

    function renderReport() {
      output.hidden = false;
      runLabel.textContent = `Запуск #${attempt.runId}`;
      runState.classList.toggle("f12-completed", Boolean(report));
      show(runState, report ? (report.issues_count === 0 ? "Проверка завершена. Проблем не обнаружено" : "Проверка завершена")
        : "Состояние проверки");
      metrics.hidden = issues.hidden = !report;
      if (!report) return;
      metricValues.get("total_rows").textContent = number.format(report.total_rows);
      metricValues.get("issues_count").textContent = number.format(report.issues_count);
      for (const [, { key }] of categories) metricValues.get(key).textContent = number.format(report.summary[key]);
      metricValues.get("issues_count").classList.toggle("f12-nonzero", report.issues_count > 0);
      updateLimitNotice();
    }

    async function loadSummary() {
      if (!active || !attempt?.runId || summaryLoading) return;
      const { runId } = attempt;
      const version = context;
      summaryLoading = true;
      show(summaryStatus, "Загружаем сводку проверки…");
      show(summaryError);
      retrySummary.hidden = true;
      syncControls();
      try {
        const data = await getShared(runPath(runId));
        if (!active || version !== context) return;
        if (data?.run_id === runId && typeof data.status === "string" && data.status !== "completed") {
          throw new ApiError("UNKNOWN_STATUS", "Сервер вернул неизвестный статус проверки. Запросите состояние запуска снова.");
        }
        if (!validReport(data, runId)) throw new ApiError("INVALID_RESPONSE", "Сервер вернул сводку проверки в неожиданном формате.");
        const firstReport = report === null;
        attempt.report = report = data;
        show(summaryStatus);
        renderReport();
        if (firstReport) loadIssues();
      } catch (error) {
        if (!active || version !== context) return;
        show(summaryStatus);
        show(summaryError, errorMessage(error, "summary"));
        retrySummary.hidden = false;
      } finally {
        if (active && version === context) {
          summaryLoading = false;
          syncControls();
        }
      }
    }

    function updateLimitNotice() {
      if (unfilteredTotal !== null && report.issues_count > unfilteredTotal) {
        show(limitNotice, `В отчёте сохранено ${number.format(unfilteredTotal)} из ${number.format(report.issues_count)} обнаруженных проблем. Лимит отчёта — ${number.format(issueLimit)} записей.`);
      } else if (unfilteredTotal === null && report.issues_count > issueLimit) {
        show(limitNotice, `Обнаружено ${number.format(report.issues_count)} проблем. В отчёте может быть не более ${number.format(issueLimit)} записей.`);
      } else {
        show(limitNotice);
      }
    }

    function changeFilter() {
      page = 1;
      total = null;
      loadIssues();
    }

    function changePageSize() {
      page = 1;
      loadIssues();
    }

    function changePage(requested) {
      if (requested < 1 || requested > Math.ceil((total ?? 0) / Number(pageSize.value))) return;
      page = requested;
      loadIssues();
    }

    function renderPagination() {
      const pageCount = Math.ceil((total ?? 0) / Number(pageSize.value));
      pages.hidden = pageCount === 0;
      previous.hidden = next.hidden = pageCount <= 1;
      previous.disabled = page <= 1;
      next.disabled = page >= pageCount;
      pageLabel.textContent = pageCount ? `Страница ${number.format(page)} из ${number.format(pageCount)}` : "";
      show(found, total === null ? "" : `Найдено: ${number.format(total)}`);
    }

    async function loadIssues(correctingPage = false) {
      if (!active || !report) return;
      const { runId } = attempt;
      const version = context;
      const request = ++issuesRequest;
      const params = { page, page_size: Number(pageSize.value) };
      if (filter.value) params.issue_type = filter.value;
      else latestUnfilteredRequest = request;
      issuesLoading = true;
      rows.replaceChildren();
      scroller.hidden = true;
      show(displayed);
      show(issuesStatus, "Загружаем список проблем…");
      show(issuesError);
      retryIssues.hidden = true;
      renderPagination();
      syncControls();
      try {
        const data = await getShared(`${runPath(runId)}/issues`, params);
        if (!active || context !== version) return;
        if (!validIssues(data, params)) throw new ApiError("INVALID_RESPONSE", "Сервер вернул список проблем в неожиданном формате.");
        if (request === latestUnfilteredRequest) {
          unfilteredTotal = data.total;
          updateLimitNotice();
        }
        if (request !== issuesRequest) return;
        total = data.total;
        const lastPage = Math.max(1, Math.ceil(total / params.page_size));
        if (page > lastPage) {
          page = lastPage;
          if (correctingPage) throw new ApiError("INVALID_RESPONSE", "Количество записей изменилось. Повторите загрузку проблем.");
          loadIssues(true);
          return;
        }
        rows.replaceChildren(...data.items.map(problemRow));
        scroller.hidden = !data.items.length;
        show(displayed, `Показано ${number.format(data.items.length)} из ${number.format(total)}`);
        const expected = expectedPageLength(total, params);
        if (data.items.length < expected) {
          show(issuesStatus, `Неполная страница. Получено ${number.format(data.items.length)} из ${number.format(expected)} ожидаемых записей.`);
          retryIssues.hidden = false;
        } else {
          show(issuesStatus, data.items.length ? "" : params.issue_type ? "Нет проблем выбранного типа" : "Нет записей для отображения.");
        }
        renderPagination();
      } catch (error) {
        if (!active || context !== version || request !== issuesRequest) return;
        show(issuesStatus);
        show(issuesError, errorMessage(error, "issues"));
        retryIssues.hidden = false;
        renderPagination();
      } finally {
        if (active && context === version && request === issuesRequest) {
          issuesLoading = false;
          syncControls();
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

import { createExportPanel } from "./f13_export.js";

// Внутри mount(root) рядом с результатами проверки:
const exportPanel = createExportPanel();
root.append(exportPanel.node); // или положить в контейнер рядом со сводкой

// Когда пользователь выбрал датасет или завершилась проверка:
exportPanel.update({ runId: currentRunId, dataset: currentDataset });