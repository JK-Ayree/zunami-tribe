import { api, ApiError, registerMock } from "./api.js";
import { el } from "./ui.js";

const PAGE_SIZES = [25, 50, 100];
const DEFAULT_PAGE_SIZE = 50;
const FILTER_DELAY = 350;
const number = new Intl.NumberFormat("ru-RU");
const demo = new URLSearchParams(location.search).has("mock");
const datasetsPath = demo ? "/f05-demo/datasets" : "/datasets";
const rowsPath = (id) => `${datasetsPath}/${id}/rows`;

const cellText = (value) => {
  if (value == null) return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
};
const cellValue = (row, column) => Object.hasOwn(row, column) ? row[column] : null;
const columnLabel = (column) => column === "" ? "(Без названия)" : column;

function renderCell(value) {
  const text = cellText(value);
  const content = el("div", {}, text);
  if (text.length <= 120 && text.split("\n", 4).length <= 3) {
    return el("td", { class: value == null ? "f05-null" : null }, content);
  }
  const preview = text.match(/^[^\n]{0,80}/u)[0];
  return el("td", {}, el("details", { class: "f05-cell-details" }, el("summary", {}, `${preview}…`), content));
}

if (demo) {
  const products = ["Ноутбук", "Монитор", "Клавиатура", "Док-станция"];
  const cities = ["Владивосток", "Хабаровск", "Иркутск"];
  const sales = Array.from({ length: 128 }, (_, index) => ({
    id: index + 1,
    product: products[index % products.length],
    price: index === 0 ? 0 : 1900 + (index * 370) % 45000,
    quantity: index % 12,
    paid: index % 3 !== 0,
    city: cities[index % cities.length],
    channel: index % 2 ? "Магазин" : "Онлайн",
    order_date: `2026-11-${String(index % 28 + 1).padStart(2, "0")}`,
    note: index === 0 ? null : index === 1
      ? '<img src="x" onerror="alert(1)">'
      : index === 2 ? "Комментарий".repeat(36) : "Обычная поставка",
  }));
  const inventory = [
    { sku: "SP-170", stock: 0, available: false, location: null },
    { sku: "SP-204", stock: 18, available: true, location: { aisle: 4, shelf: "B" } },
    { sku: "SP-315", stock: 6, available: true, location: ["A", 2] },
  ];
  const fixtures = [
    { name: "Продажи за месяц", source: "csv", filename: "sales.csv", columns: Object.keys(sales[0]), rows: sales },
    { name: "Складские остатки", source: "json", filename: "inventory.json", columns: Object.keys(inventory[0]), rows: inventory },
    { name: "Архив продаж", source: "csv", filename: "archive.csv", columns: ["id", "product", "price"], rows: [] },
  ];
  const collator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });
  const items = fixtures.map(({ name, source, filename, columns, rows }, index) => {
    const id = index + 1;
    registerMock("GET", rowsPath(id), ({ params }) => {
      const { page = 1, page_size = DEFAULT_PAGE_SIZE, sort_by, sort_dir = "asc", filter_col, filter_value } = params;
      if (!Number.isInteger(page) || page < 1 || !PAGE_SIZES.includes(page_size)
          || !["asc", "desc"].includes(sort_dir)
          || (sort_by !== undefined && !columns.includes(sort_by))
          || (filter_col !== undefined && !columns.includes(filter_col))) {
        throw new ApiError("validation_error", "Invalid query parameters", 400);
      }

      let matching = rows;
      if (filter_col !== undefined && filter_value !== undefined) {
        const search = filter_value.toLowerCase();
        matching = rows.filter((row) => row[filter_col] != null && cellText(row[filter_col]).toLowerCase().includes(search));
      }
      if (sort_by !== undefined) {
        matching = [...matching].sort((a, b) => {
          const left = a[sort_by];
          const right = b[sort_by];
          if (left == null) return right == null ? 0 : 1;
          if (right == null) return -1;
          const comparison = typeof left === "number" && typeof right === "number"
            ? left - right
            : collator.compare(cellText(left), cellText(right));
          return sort_dir === "asc" ? comparison : -comparison;
        });
      }
      const start = (page - 1) * page_size;
      return { columns, rows: matching.slice(start, start + page_size), page, page_size, total: matching.length };
    });
    return {
      id, name, columns, source_type: source, original_filename: filename,
      row_count: rows.length, has_cleaned: false, created_at: "2026-11-27T15:00:00Z",
    };
  });
  // Отдельные пути сохраняют общие моки /datasets для других экранов.
  registerMock("GET", datasetsPath, () => ({ items, total: items.length }));
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isColumns = (value) => Array.isArray(value) && value.every((column) => typeof column === "string");

function isDatasetList(data) {
  return isCount(data?.total) && Array.isArray(data.items) && data.total === data.items.length
    && data.items.every((item) => Number.isSafeInteger(item?.id) && typeof item.name === "string"
      && typeof item.source_type === "string" && isCount(item.row_count) && isColumns(item.columns))
    && new Set(data.items.map((item) => item.id)).size === data.items.length;
}

function isRowPage(data, pageSize) {
  return isColumns(data?.columns) && Array.isArray(data.rows) && isCount(data.total)
    && Number.isSafeInteger(data.page) && data.page >= 1 && data.page_size === pageSize
    && data.rows.length === Math.min(pageSize, Math.max(0, data.total - (data.page - 1) * pageSize))
    && (data.columns.length > 0 || data.rows.length === 0)
    && data.rows.every((row) => row && typeof row === "object" && !Array.isArray(row));
}

function errorMessage(error, resource) {
  if (error instanceof ApiError) {
    if (error.code === "NETWORK") return "Нет связи с сервером. Проверьте подключение и повторите попытку.";
    if (error.status === 404 && resource === "rows" && error.code === "not_found" && error.message !== "Not Found") {
      return "Датасет не найден. Обновите список датасетов или выберите другой.";
    }
    if ([404, 405, 501, 503].includes(error.status)) {
      return resource === "list"
        ? "Список датасетов недоступен. Проверьте подключение серверной части загрузки."
        : "Просмотр строк недоступен. Проверьте подключение серверной части таблицы.";
    }
    if (error.code === "validation_error" || error.status === 400) {
      return "Сервер отклонил параметры запроса. Проверьте выбранный столбец, фильтр или размер страницы.";
    }
  }
  return resource === "list" ? "Не удалось получить список датасетов." : "Не удалось загрузить строки датасета.";
}

let dispose;

export const view = {
  id: "table",
  title: "Таблица данных",
  group: "quality",
  order: 50,

  mount(root) {
    const state = {
      datasets: new Map(), dataset: null, columns: [], page: 1, pageSize: DEFAULT_PAGE_SIZE,
      sortBy: null, sortDir: "asc", filterColumn: null, filterValue: "",
    };
    let active = true;
    let rowRequest = 0;
    let filterTimer;
    let headers = [];

    dispose = () => {
      active = false;
      clearTimeout(filterTimer);
    };

    const button = (label, onclick) => el("button", { type: "button", class: "f05-button", onclick }, label);
    const field = (label, control) => el("label", { class: "f05-field" }, el("span", {}, label), control);

    const datasetPicker = el("select", { id: "f05-dataset", onchange: chooseDataset },
      el("option", { value: "" }, "Выберите датасет"));
    const refresh = button("Обновить список", loadDatasets);
    const datasetInfo = el("p", { class: "f05-meta", hidden: true });

    const filterPicker = el("select", { id: "f05-filter-column", onchange: filterColumnChanged },
      el("option", { value: "" }, "Без фильтра"));
    const filterInput = el("input", { id: "f05-filter-value", type: "text", oninput: filterValueChanged });
    const reset = button("Сбросить", resetFilter);
    const filters = el("div", { class: "f05-filters", hidden: true },
      field("Столбец для фильтра", filterPicker), field("Значение (содержит)", filterInput), reset);

    const head = el("tr");
    const body = el("tbody");
    const table = el("table", { class: "f05-table", "aria-label": "Строки датасета" }, el("thead", {}, head), body);
    const scroller = el("div", {
      class: "f05-scroll", role: "region", "aria-label": "Область прокрутки таблицы", tabindex: 0, hidden: true,
    }, table);

    const status = el("p", { class: "f05-status", role: "status" });
    const error = el("p", { class: "f05-error", role: "alert" });
    const actions = el("div", { class: "f05-actions" });
    const notice = el("div", { class: "f05-notice", hidden: true }, status, error, actions);

    const count = el("span", { class: "f05-count", role: "status" });
    const pageLabel = el("span", { class: "f05-page-label" });
    const previous = button("Назад", () => changePage(state.page - 1));
    const next = button("Далее", () => changePage(state.page + 1));
    const pageSize = el("select", { id: "f05-page-size", onchange: changePageSize },
      PAGE_SIZES.map((size) => el("option", { value: size, selected: size === DEFAULT_PAGE_SIZE }, String(size))));
    const footer = el("div", { class: "f05-footer", hidden: true },
      count, el("div", { class: "f05-pagination" }, previous, pageLabel, next), field("Строк на странице", pageSize));

    root.append(el("section", { class: "f05-screen", "aria-labelledby": "f05-title" },
      el("h2", { id: "f05-title" }, "Таблица данных"),
      el("p", { class: "f05-description" }, "Просматривайте, фильтруйте и сортируйте загруженные данные"),
      demo ? el("p", { class: "f05-demo" }, "Демонстрационный режим · Тестовые датасеты") : null,
      el("div", { class: "f05-card f05-controls" },
        el("div", { class: "f05-dataset" }, field("Датасет", datasetPicker), refresh), datasetInfo, filters),
      el("div", { class: "f05-card" }, scroller, notice, footer),
    ));

    function showNotice(message = "", { failure = false, action } = {}) {
      status.textContent = failure ? "" : message;
      error.textContent = failure ? message : "";
      actions.replaceChildren(...(action ? [action] : []));
      notice.hidden = !message;
    }

    function syncFilters() {
      filterPicker.value = state.filterColumn === null ? "" : String(state.columns.indexOf(state.filterColumn));
      filterInput.value = state.filterValue;
      filterPicker.disabled = state.columns.length === 0;
      filterInput.disabled = state.filterColumn === null;
      reset.disabled = state.filterColumn === null && state.filterValue === "";
    }

    function setColumns(columns) {
      if (columns.length === state.columns.length && columns.every((column, i) => column === state.columns[i])) return;
      state.columns = columns;
      if (state.filterColumn !== null && !columns.includes(state.filterColumn)) {
        state.filterColumn = null;
        state.filterValue = "";
      }
      if (!columns.includes(state.sortBy)) state.sortBy = null;
      filterPicker.replaceChildren(el("option", { value: "" }, "Без фильтра"),
        ...columns.map((column, i) => el("option", { value: i }, columnLabel(column))));
      syncFilters();
      headers = columns.map((column) => {
        const indicator = el("span", { class: "f05-sort-icon", "aria-hidden": "true" });
        const control = el("button", { type: "button", class: "f05-sort", onclick: () => changeSort(column) },
          el("span", {}, columnLabel(column)), indicator);
        return { column, indicator, cell: el("th", { scope: "col" }, control) };
      });
      head.replaceChildren(...headers.map(({ cell }) => cell));
    }

    function syncSort() {
      for (const { column, indicator, cell } of headers) {
        if (column === state.sortBy) {
          cell.setAttribute("aria-sort", state.sortDir === "asc" ? "ascending" : "descending");
          indicator.textContent = state.sortDir === "asc" ? "↑" : "↓";
        } else {
          cell.removeAttribute("aria-sort");
          indicator.textContent = "↕";
        }
      }
    }

    function clearRows({ keepHeaders = false, busy = false } = {}) {
      body.replaceChildren();
      scroller.hidden = !keepHeaders || !state.columns.length;
      scroller.scrollTop = 0;
      table.setAttribute("aria-busy", String(busy));
      footer.hidden = !state.dataset || refresh.disabled;
      count.textContent = "";
      pageLabel.textContent = "";
      previous.disabled = next.disabled = true;
    }

    function selectDataset(dataset) {
      if (state.dataset?.id !== dataset?.id) {
        state.page = 1;
        state.sortBy = state.filterColumn = null;
        state.sortDir = "asc";
        state.filterValue = "";
      }
      state.dataset = dataset;
      datasetPicker.value = dataset ? String(dataset.id) : "";
      setColumns(dataset?.columns ?? []);
      syncFilters();
      syncSort();
      filters.hidden = datasetInfo.hidden = !dataset;
      if (dataset) {
        datasetInfo.textContent = `${dataset.source_type.toUpperCase()} · Строк: ${number.format(dataset.row_count)} · Столбцов: ${number.format(dataset.columns.length)}`;
      }
    }

    async function loadDatasets() {
      clearTimeout(filterTimer);
      rowRequest++;
      refresh.disabled = datasetPicker.disabled = true;
      filters.hidden = datasetInfo.hidden = true;
      clearRows();
      showNotice("Загружаем список датасетов…");

      try {
        const data = await api.get(datasetsPath);
        if (!active) return;
        if (!isDatasetList(data)) {
          showNotice("Сервер вернул список датасетов в неожиданном формате.", { failure: true, action: button("Повторить", loadDatasets) });
          return;
        }

        state.datasets = new Map(data.items.map((item) => [String(item.id), item]));
        datasetPicker.replaceChildren(el("option", { value: "" }, "Выберите датасет"),
          ...data.items.map((item) => el("option", { value: item.id }, `${item.name} · #${item.id}`)));
        datasetPicker.disabled = !data.items.length;
        selectDataset(state.datasets.get(String(state.dataset?.id)) ?? null);
      } catch (e) {
        if (active) showNotice(errorMessage(e, "list"), { failure: true, action: button("Повторить", loadDatasets) });
        return;
      } finally {
        if (active) refresh.disabled = false;
      }

      if (state.dataset) {
        loadRows();
      } else {
        showDatasetPrompt();
      }
    }

    function showDatasetPrompt() {
      clearRows();
      if (state.datasets.size) {
        showNotice("Выберите датасет, чтобы просмотреть его строки.");
      } else {
        const upload = document.querySelector('#nav a[data-id="upload"]');
        showNotice("Загруженных датасетов пока нет.", {
          action: upload ? el("a", { class: "f05-button", href: upload.getAttribute("href") }, "Загрузить датасет") : null,
        });
      }
    }

    function chooseDataset() {
      selectDataset(state.datasets.get(datasetPicker.value) ?? null);
      if (state.dataset) {
        loadRows();
      } else {
        clearTimeout(filterTimer);
        rowRequest++;
        showDatasetPrompt();
      }
    }

    function hasFilter() {
      return state.filterColumn !== null && state.filterValue !== "";
    }

    function filterColumnChanged() {
      const wasFiltered = hasFilter();
      state.filterColumn = filterPicker.value === "" ? null : state.columns[Number(filterPicker.value)];
      if (state.filterColumn === null) state.filterValue = "";
      syncFilters();
      if (wasFiltered || hasFilter() || state.page > 1) {
        state.page = 1;
        loadRows();
      }
    }

    function filterValueChanged() {
      if (state.filterValue === filterInput.value) return;
      state.filterValue = filterInput.value;
      reset.disabled = false;
      state.page = 1;
      loadRows(FILTER_DELAY);
    }

    function resetFilter() {
      state.filterColumn = null;
      state.filterValue = "";
      state.page = 1;
      syncFilters();
      loadRows();
    }

    function changeSort(column) {
      state.sortDir = state.sortBy === column && state.sortDir === "asc" ? "desc" : "asc";
      state.sortBy = column;
      state.page = 1;
      loadRows();
    }

    function changePage(page) {
      state.page = page;
      loadRows();
    }

    function changePageSize() {
      state.pageSize = Number(pageSize.value);
      changePage(1);
    }

    function loadRows(delay = 0) {
      clearTimeout(filterTimer);
      const request = ++rowRequest;
      syncSort();
      clearRows({ keepHeaders: !scroller.hidden, busy: true });
      showNotice(delay ? "Подготавливаем фильтр…" : "Загружаем строки…");
      if (delay) {
        filterTimer = setTimeout(() => fetchRows(request), delay);
      } else {
        fetchRows(request);
      }
    }

    async function fetchRows(request, correctingPage = false) {
      const params = { page: state.page, page_size: state.pageSize };
      if (state.sortBy !== null) {
        params.sort_by = state.sortBy;
        params.sort_dir = state.sortDir;
      }
      if (hasFilter()) {
        params.filter_col = state.filterColumn;
        params.filter_value = state.filterValue;
      }
      let path = rowsPath(state.dataset.id);
      // api.get пропускает пустые значения параметров, а ключ JSON может быть пустой строкой.
      if (!demo) {
        const emptyColumn = new URLSearchParams();
        for (const key of ["sort_by", "filter_col"]) {
          if (params[key] === "") emptyColumn.set(key, "");
        }
        if (emptyColumn.size) path += `?${emptyColumn}`;
      }

      try {
        const data = await api.get(path, params);
        if (!active || request !== rowRequest) return;
        if (!isRowPage(data, params.page_size)) {
          showRowsError("Сервер вернул строки датасета в неожиданном формате.");
          return;
        }

        const pages = Math.ceil(data.total / data.page_size);
        if (pages && data.page > pages) {
          if (correctingPage) {
            state.page = 1;
            showRowsError("Количество строк изменилось. Повторите запрос с первой страницы.");
          } else {
            state.page = pages;
            await fetchRows(request, true);
          }
          return;
        }
        state.page = pages ? data.page : 1;
        renderRows(data, pages);
      } catch (e) {
        if (active && request === rowRequest) showRowsError(errorMessage(e, "rows"));
      }
    }

    function showRowsError(message) {
      table.setAttribute("aria-busy", "false");
      showNotice(message, { failure: true, action: button("Повторить", () => loadRows()) });
    }

    function renderRows(data, pages) {
      setColumns(data.columns);
      syncSort();
      body.replaceChildren(...data.rows.map((row) => el("tr", {},
        data.columns.map((column) => renderCell(cellValue(row, column))))));
      table.setAttribute("aria-busy", "false");
      scroller.hidden = !data.columns.length;
      count.textContent = `Найдено строк: ${number.format(data.total)}${hasFilter() ? " · Фильтр применён" : ""}`;
      pageLabel.textContent = `Страница ${pages ? number.format(state.page) : "—"} из ${number.format(pages)}`;
      previous.disabled = state.page <= 1;
      next.disabled = state.page >= pages;

      if (data.rows.length) {
        showNotice();
      } else if (hasFilter()) {
        showNotice("Нет данных по вашему запросу. Попробуйте изменить или сбросить фильтр", {
          action: button("Сбросить фильтр", resetFilter),
        });
      } else {
        showNotice("В этом датасете нет строк.");
      }
    }

    loadDatasets();
  },

  unmount() {
    dispose?.();
    dispose = undefined;
  },
};
