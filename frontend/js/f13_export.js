import { api, registerMock } from "./api.js";
import { el, toast } from "./ui.js";

// Моки для ?mock
registerMock("GET", "/validation-runs/1/export", ({ params }) => {
  if (params.format === "json") {
    return JSON.stringify(
      {
        run_id: 1,
        summary: { missing_values: 1, duplicates: 1, inconsistent_values: 0, rule_violations: 1 },
        items: [
          { row_index: 2, column_name: "email", issue_type: "missing_value", value: null, message: "Missing value" },
          { row_index: 5, column_name: "age", issue_type: "rule_violation", value: -5, message: "Out of range 0..120" },
        ],
      },
      null,
      2,
    );
  }
  return "\uFEFFrow_index,column_name,issue_type,value,message\n2,email,missing_value,,Missing value\n5,age,rule_violation,-5,Out of range 0..120\n";
});

registerMock("GET", "/datasets/1/export", () =>
  "\uFEFFname,age,email\nAlex,25,alex@example.com\nMaria,30,maria@example.com\n",
);

/**
 * Создаёт панель с тремя кнопками экспорта для встраивания в экран F12 (результаты проверки).
 *
 * Использование в f12_validate.js:
 *   const exportPanel = createExportPanel();
 *   // добавить exportPanel.node рядом с результатами
 *   // при смене датасета / после проверки вызывать:
 *   exportPanel.update({ runId: run?.run_id ?? null, dataset: selectedDataset });
 */
export function createExportPanel(initial = {}) {
  const state = {
    runId: initial.runId ?? null,
    dataset: initial.dataset ?? null, // ожидается объект датасета из GET /api/datasets ({ id, has_cleaned, ... })
    activeTask: null, // "report-csv" | "report-json" | "cleaned-csv" | null
  };

  const errorBox = el("div", { class: "error-box", hidden: true });
  const loadingText = el("span", { class: "muted", hidden: true });

  const csvReportBtn = el(
    "button",
    { class: "btn", onclick: () => downloadReport("csv") },
    "Скачать отчёт (CSV)",
  );
  const jsonReportBtn = el(
    "button",
    { class: "btn", onclick: () => downloadReport("json") },
    "Скачать отчёт (JSON)",
  );
  const cleanedCsvBtn = el(
    "button",
    { class: "btn", onclick: () => downloadCleaned() },
    "Скачать очищенные данные (CSV)",
  );

  const node = el(
    "div", { class: "export-panel" },
    el("div", { class: "toolbar" }, csvReportBtn, jsonReportBtn, cleanedCsvBtn, loadingText),
    errorBox,
  );

  function syncButtons() {
    const busy = state.activeTask !== null;
    const hasRun = state.runId !== null && state.runId !== undefined;
    const hasDataset = Boolean(state.dataset?.id);
    const hasCleaned = Boolean(state.dataset?.has_cleaned);

    csvReportBtn.textContent = state.activeTask === "report-csv" ? "Скачивание CSV..." : "Скачать отчёт (CSV)";
    jsonReportBtn.textContent = state.activeTask === "report-json" ? "Скачивание JSON..." : "Скачать отчёт (JSON)";
    cleanedCsvBtn.textContent = state.activeTask === "cleaned-csv" ? "Скачивание..." : "Скачать очищенные данные (CSV)";

    csvReportBtn.disabled = busy || !hasRun;
    jsonReportBtn.disabled = busy || !hasRun;
    cleanedCsvBtn.disabled = busy || !hasDataset || !hasCleaned;

    csvReportBtn.title = hasRun ? "" : "Сначала запустите проверку качества (F12)";
    jsonReportBtn.title = hasRun ? "" : "Сначала запустите проверку качества (F12)";
    cleanedCsvBtn.title = !hasDataset
      ? "Выберите датасет"
      : hasCleaned
        ? ""
        : "Очищенные данные ещё не подготовлены (has_cleaned = false)";

    loadingText.hidden = !busy;
    if (busy) loadingText.textContent = "Формирование файла...";
  }

  async function downloadReport(format) {
    if (state.activeTask !== null || state.runId == null) return;
    state.activeTask = format === "json" ? "report-json" : "report-csv";
    errorBox.hidden = true;
    syncButtons();

    try {
      await api.download(
        `/validation-runs/${state.runId}/export`,
        { format },
        `validation_report_${state.runId}.${format}`,
      );
      toast(`Отчёт (${format.toUpperCase()}) скачан`);
    } catch (err) {
      const msg = err.message || "Не удалось скачать отчёт";
      errorBox.textContent = `Ошибка экспорта отчёта: ${msg}`;
      errorBox.hidden = false;
      toast(msg, "error");
    } finally {
      state.activeTask = null;
      syncButtons();
    }
  }

  async function downloadCleaned() {
    if (state.activeTask !== null || !state.dataset?.id || !state.dataset?.has_cleaned) return;
    state.activeTask = "cleaned-csv";
    errorBox.hidden = true;
    syncButtons();

    try {
      await api.download(
        `/datasets/${state.dataset.id}/export`,
        { clean: true, format: "csv" },
        `dataset_${state.dataset.id}_cleaned.csv`,
      );
      toast("Очищенные данные (CSV) скачаны");
    } catch (err) {
      const msg = err.message || "Не удалось скачать очищенные данные";
      errorBox.textContent = `Ошибка экспорта очищенных данных: ${msg}`;
      errorBox.hidden = false;
      toast(msg, "error");
    } finally {
      state.activeTask = null;
      syncButtons();
    }
  }

  function update({ runId, dataset } = {}) {
    if (runId !== undefined) state.runId = runId;
    if (dataset !== undefined) state.dataset = dataset;
    errorBox.hidden = true;
    syncButtons();
  }

  syncButtons();

  return { node, update };
}