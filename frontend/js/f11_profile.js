import { api, ApiError, registerMock } from "./api.js";
import { el } from "./ui.js";

const demo = new URLSearchParams(location.search).has("mock");
const datasetsPath = demo ? "/f11-demo/datasets" : "/datasets";
const profilePath = (id) => `${datasetsPath}/${id}/profile`;
const integer = new Intl.NumberFormat("ru-RU", { useGrouping: "always" });
const decimal = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

if (demo) {
  const column = (name, dtype, filled_count, missing_count, missing_percent, unique_count) => ({
    name, dtype, filled_count, missing_count, missing_percent, unique_count,
  });
  const fixtures = [
    {
      id: 123, name: "Сотрудники", filename: "employees.csv", source: "csv",
      rows: 1250, duplicates: 42,
      columns: [
        column("age", "int", 1210, 40, 3.2, 48),
        column("city", "string", 1250, 0, 0, 12),
        column("salary", "float", 1198, 52, 4.16, 860),
        column("active", "boolean", 1250, 0, 0, 2),
        column("hire_date", "date", 1225, 25, 2, 740),
        column("attributes", "other", 1100, 150, 12, 380),
      ],
    },
    {
      id: 124, name: "Склады", filename: "warehouses.json", source: "json",
      rows: 24, duplicates: 0,
      columns: [
        column("warehouse_id", "int", 24, 0, 0, 24),
        column("warehouse_name", "string", 24, 0, 0, 24),
        column("capacity", "int", 24, 0, 0, 12),
      ],
    },
    {
      id: 125, name: "Пустой архив", filename: "archive.csv", source: "csv",
      rows: 0, duplicates: 0,
      columns: [column("record_id", "int", 0, 0, 0, 0), column("archived_at", "date", 0, 0, 0, 0)],
    },
  ];

  const items = fixtures.map(({ id, name, filename, source, rows, duplicates, columns }) => {
    registerMock("GET", profilePath(id), () => ({
      dataset_id: id, name, original_filename: filename, row_count: rows,
      column_count: columns.length, duplicate_count: duplicates, columns,
    }));
    return {
      id, name, original_filename: filename, source_type: source, row_count: rows,
      columns: columns.map(({ name }) => name), has_cleaned: false, created_at: "2026-11-27T15:00:00Z",
    };
  });
  registerMock("GET", datasetsPath, () => ({ items, total: items.length }));
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

function isDatasetList(data) {
  return Array.isArray(data?.items) && data.total === data.items.length
    && data.items.every((item) => Number.isSafeInteger(item?.id) && typeof item.name === "string")
    && new Set(data.items.map(({ id }) => id)).size === data.items.length;
}

function isColumn(column) {
  return typeof column?.name === "string" && typeof column.dtype === "string"
    && isCount(column.filled_count) && isCount(column.missing_count) && isCount(column.unique_count)
    && typeof column.missing_percent === "number" && column.missing_percent >= 0 && column.missing_percent <= 100;
}

function isProfile(data, datasetId) {
  return data?.dataset_id === datasetId && typeof data.name === "string" && typeof data.original_filename === "string"
    && isCount(data.row_count) && isCount(data.column_count) && isCount(data.duplicate_count)
    && Array.isArray(data.columns) && data.columns.every(isColumn);
}

function apiMessage(error, resource) {
  const list = resource === "list";
  if (error instanceof ApiError) {
    if (error.code === "NETWORK") return "Нет связи с сервером. Проверьте подключение и повторите попытку.";
    if (!list && error.status === 404 && error.code === "not_found" && !/^not found$/i.test(error.message.trim())) {
      return "Датасет не найден. Обновите список или выберите другой";
    }
    if ([404, 405, 501, 503].includes(error.status)) {
      return list ? "Список датасетов недоступен. Проверьте подключение серверной части загрузки."
        : "Профиль данных недоступен. Проверьте подключение серверной части F11.";
    }
    if (!list && (error.status === 400 || error.code === "processing_error")) {
      return "Не удалось сформировать профиль датасета. Повторите попытку";
    }
  }
  return list ? "Не удалось получить список датасетов." : "Не удалось загрузить профиль датасета.";
}

function formatPercent(value) {
  return value > 0 && value < 0.01 ? "менее 0,01%" : `${decimal.format(value)}%`;
}

function renderProfile(profile) {
  const metric = (label, value, icon, warning = false) => el("div", { class: "f11-card f11-metric" },
    el("dt", {}, label),
    el("dd", { class: warning ? "f11-warning" : null }, integer.format(value),
      el("span", { class: `f11-icon f11-icon-${icon}`, "aria-hidden": "true" })),
  );
  const headings = ["Столбец", "Тип данных", "Заполнено", "Пропуски", "% пропусков", "Уникальных"];
  const table = el("table", { class: "f11-table", "aria-labelledby": "f11-columns-title" },
    el("thead", {}, el("tr", {}, headings.map((heading) => el("th", { scope: "col" }, heading)))),
    el("tbody", {}, profile.columns.map((column) => el("tr", {},
      el("th", { scope: "row" }, column.name || "(Без названия)"),
      el("td", {}, el("span", { class: "f11-type" }, column.dtype)),
      el("td", {}, integer.format(column.filled_count)),
      el("td", {}, integer.format(column.missing_count)),
      el("td", { class: column.missing_percent > 0 ? "f11-warning" : null }, formatPercent(column.missing_percent)),
      el("td", {}, integer.format(column.unique_count)),
    ))),
  );

  return el("section", { class: "f11-profile", "aria-labelledby": "f11-dataset-title" },
    el("div", { class: "f11-dataset-heading" },
      el("h3", { id: "f11-dataset-title" }, profile.name),
      el("p", { class: "f11-filename" }, profile.original_filename)),
    el("dl", { class: "f11-metrics" },
      metric("Количество строк", profile.row_count, "rows"),
      metric("Количество столбцов", profile.column_count, "columns"),
      metric("Дубликаты строк", profile.duplicate_count, "duplicates", profile.duplicate_count > 0)),
    profile.row_count === 0 ? el("p", { class: "f11-empty-rows" }, "Датасет не содержит строк") : null,
    el("section", { class: "f11-card f11-columns" },
      el("h4", { id: "f11-columns-title" }, "Характеристики столбцов"),
      profile.columns.length
        ? el("div", { class: "f11-scroll", role: "region", "aria-labelledby": "f11-columns-title", tabindex: 0 }, table)
        : el("p", { class: "f11-empty-columns" }, "В датасете нет столбцов")),
  );
}

let dispose;

export const view = {
  id: "profile",
  title: "Профиль данных",
  group: "quality",
  order: 110,

  mount(root) {
    let requestId = 0;
    dispose = () => { requestId++; };

    const placeholder = () => el("option", { value: "" }, "Выберите датасет");
    const picker = el("select", { id: "f11-dataset", disabled: true, onchange: selectDataset }, placeholder());
    const refresh = el("button", { class: "f11-button", type: "button", onclick: loadDatasets }, "Обновить список");
    const controls = el("div", { class: "f11-card f11-controls" },
      el("label", { for: "f11-dataset" }, "Датасет"), el("div", { class: "f11-picker" }, picker, refresh));

    const status = el("p", { role: "status" });
    const error = el("p", { class: "f11-error", role: "alert" });
    const actions = el("div", { class: "f11-actions" });
    const notice = el("div", { class: "f11-card f11-notice", hidden: true }, status, error, actions);
    const result = el("div", { class: "f11-result" });
    root.append(el("section", { class: "f11-screen", "aria-labelledby": "f11-title" },
      el("h2", { id: "f11-title" }, "Профиль данных"),
      el("p", { class: "f11-description" }, "Изучайте структуру и статистические характеристики датасетов"),
      demo ? el("p", { class: "f11-demo" }, "Демонстрационный режим · Тестовые датасеты") : null,
      controls, notice, result,
    ));

    function showNotice(message = "", { failure = false, action } = {}) {
      notice.hidden = !message;
      status.textContent = failure ? "" : message;
      error.textContent = failure ? message : "";
      actions.replaceChildren();
      if (action) actions.append(action);
    }

    function showError(message, retry) {
      showNotice(message, {
        failure: true,
        action: el("button", { class: "f11-button", type: "button", onclick: retry }, "Повторить"),
      });
    }

    async function loadDatasets() {
      const request = ++requestId;
      const selected = picker.value;
      refresh.disabled = picker.disabled = true;
      controls.setAttribute("aria-busy", "true");
      result.replaceChildren();
      result.removeAttribute("aria-busy");
      showNotice("Загружаем список датасетов…");

      let data;
      try {
        data = await api.get(datasetsPath);
      } catch (e) {
        if (request === requestId) showError(apiMessage(e, "list"), loadDatasets);
        return;
      } finally {
        if (request === requestId) {
          refresh.disabled = false;
          controls.removeAttribute("aria-busy");
        }
      }

      if (request !== requestId) return;
      if (!isDatasetList(data)) {
        showError("Сервер вернул список датасетов в неожиданном формате.", loadDatasets);
        return;
      }

      picker.replaceChildren(placeholder());
      for (const { id, name } of data.items) {
        picker.append(el("option", { value: id }, `${name} · #${id}`));
      }
      picker.disabled = data.items.length === 0;
      if (data.items.some(({ id }) => String(id) === selected)) picker.value = selected;

      if (data.items.length) {
        selectDataset();
      } else {
        const upload = document.querySelector('#nav a[data-id="upload"]');
        showNotice("Загруженных датасетов пока нет", {
          action: upload ? el("a", { class: "f11-button", href: upload.getAttribute("href") }, "Загрузить датасет") : null,
        });
      }
    }

    async function selectDataset() {
      const request = ++requestId;
      result.replaceChildren();
      result.removeAttribute("aria-busy");
      if (picker.value === "") {
        showNotice("Выберите датасет, чтобы просмотреть его профиль.");
        return;
      }

      const datasetId = Number(picker.value);
      result.setAttribute("aria-busy", "true");
      showNotice("Загружаем профиль датасета…");
      let data;
      try {
        data = await api.get(profilePath(datasetId));
      } catch (e) {
        if (request === requestId) showError(apiMessage(e, "profile"), selectDataset);
        return;
      } finally {
        if (request === requestId) result.removeAttribute("aria-busy");
      }

      if (request !== requestId) return;
      if (!isProfile(data, datasetId)) {
        showError("Сервер вернул профиль датасета в неожиданном формате.", selectDataset);
        return;
      }
      result.replaceChildren(renderProfile(data));
      showNotice();
    }

    loadDatasets();
  },

  unmount() {
    dispose?.();
    dispose = undefined;
  },
};
