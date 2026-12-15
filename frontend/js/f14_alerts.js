import { api, registerMock, ApiError } from "./api.js";
import { el, toast } from "./ui.js";

// ---------- моки для ?mock ----------
let mockAlerts = [
  { id: 1, host_id: 1, host_name: "lab-server-01", rule_id: 1,    kind: "threshold", status: "firing",   message: "CPU выше порога: 85% (порог 80%)", severity: "high",   started_at: "2026-11-27T15:00:00Z", resolved_at: null },
  { id: 2, host_id: 2, host_name: "db-01",         rule_id: null, kind: "offline",   status: "firing",   message: "Хост недоступен более 30 секунд",  severity: "high",   started_at: "2026-11-27T14:50:00Z", resolved_at: null },
  { id: 3, host_id: 1, host_name: "lab-server-01", rule_id: 2,    kind: "threshold", status: "resolved", message: "RAM выше порога: 92% (порог 90%)", severity: "medium", started_at: "2026-11-27T12:00:00Z", resolved_at: "2026-11-27T12:30:00Z" },
];

function registerResolveMock(alertId) {
  registerMock("POST", `/alerts/${alertId}/resolve`, () => {
    const idx = mockAlerts.findIndex((a) => a.id === alertId);
    if (idx === -1) throw new ApiError("not_found", "Уведомление не найдено", 404);
    mockAlerts[idx] = { ...mockAlerts[idx], status: "resolved", resolved_at: new Date().toISOString() };
    return { ok: true };
  });
}

registerMock("GET", "/alerts", ({ params }) => {
  const status = params?.status;
  const filtered = status ? mockAlerts.filter((a) => a.status === status) : mockAlerts;
  return { items: filtered.map((a) => ({ ...a })), total: filtered.length };
});
for (const a of mockAlerts) registerResolveMock(a.id);

// ---------- утилиты ----------
const SEVERITY_LABELS = { low: "Низкая", medium: "Средняя", high: "Высокая" };
const SEVERITY_CLASS  = { low: "sev sev-low", medium: "sev sev-warning", high: "sev sev-critical" };
const STATUS_LABELS   = { firing: "Активно", resolved: "Решено" };
const STATUS_CLASS    = { firing: "sev sev-critical", resolved: "sev sev-low" };
const KIND_LABELS     = { threshold: "Порог", offline: "Недоступность" };

function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d) ? "—" : d.toLocaleString("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function describeError(e, fallback) {
  if (e instanceof ApiError) {
    if (e.code === "NETWORK") return "Нет связи с сервером. Проверьте подключение и повторите.";
    if (e.status >= 500) return "Сервер недоступен. Попробуйте позже.";
    if (e.status === 404) return "Ресурс не найден.";
    return e.message || fallback;
  }
  return fallback;
}

// ---------- view ----------
export const view = {
  id: "alerts",
  title: "Уведомления",
  group: "monitoring",
  order: 40,

  mount(root) {
    const state = {
      tab: "firing",
      items: [],
      firingCount: 0,
      loading: false,
      error: null,
      detail: null,
      resolving: false,
    };

    // ===== header =====
    const refreshBtn = el("button", {
      class: "btn btn--secondary",
      onclick: () => loadTab(),
    }, "Обновить");

    const header = el("header", { class: "mon-page__header" },
      el("div", {},
        el("h2", { class: "mon-page__title" }, "Уведомления"),
        el("p", { class: "mon-page__subtitle" }, "Активные срабатывания и история"),
      ),
      refreshBtn,
    );

    // ===== tabs =====
    const firingCountBadge = el("span", { class: "tab__count" }, "0");
    const firingTab = el("button", {
      class: "tab tab--active",
      type: "button",
      onclick: () => switchTab("firing"),
    }, "Активные", firingCountBadge);

    const resolvedTab = el("button", {
      class: "tab",
      type: "button",
      onclick: () => switchTab("resolved"),
    }, "История");

    const tabs = el("div", { class: "tabs" }, firingTab, resolvedTab);

    // ===== error =====
    const errorBox = el("div", { class: "error-box", hidden: true });

    // ===== table =====
    const tbody = el("tbody");
    const table = el("table", { class: "table mon-table" },
      el("thead", {},
        el("tr", {},
          ["Время", "Хост", "Описание", "Важность", "Статус", "Действия"]
            .map((h) => el("th", {}, h)),
        ),
      ),
      tbody,
    );
    const card = el("div", { class: "card mon-table-card" }, table);

    // ===== modal (детали) =====
    const detailsBody = el("div", { class: "alert-details" });
    const modalTitle = el("h3", { class: "modal__title" }, "Уведомление");
    const modalResolveBtn = el("button", {
      class: "btn btn--primary",
      type: "button",
      hidden: true,
    }, "Отметить решённым");
    const modalCloseBtn = el("button", {
      class: "btn btn--secondary",
      type: "button",
      onclick: () => closeModal(),
    }, "Закрыть");

    const modal = el("div", { class: "modal", hidden: true },
      el("div", { class: "modal__card" },
        el("button", {
          class: "modal__close",
          type: "button",
          "aria-label": "Закрыть",
          onclick: () => closeModal(),
        }, "×"),
        modalTitle,
        detailsBody,
        el("div", { class: "form__actions", style: "margin-top:16px" },
          modalCloseBtn, modalResolveBtn),
      ),
    );

    // ===== сборка =====
    root.append(
      el("section", { class: "mon-page" },
        header,
        tabs,
        errorBox,
        card,
        modal,
      ),
    );

    // ===== рендер =====
    function renderTabs() {
      firingTab.classList.toggle("tab--active", state.tab === "firing");
      resolvedTab.classList.toggle("tab--active", state.tab === "resolved");
      firingCountBadge.textContent = String(state.firingCount);
    }

    function renderTable() {
      refreshBtn.disabled = state.loading;

      if (state.loading && !state.items.length) {
        tbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 6, class: "empty" }, "Загрузка...")),
        );
        return;
      }

      if (!state.items.length) {
        const msg = state.tab === "firing"
          ? "Активных уведомлений нет"
          : "История уведомлений пуста";
        tbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 6, class: "empty" }, msg)),
        );
        return;
      }

      tbody.replaceChildren(...state.items.map((a) => {
        const actions = [
          el("button", {
            class: "btn btn--secondary btn--icon",
            title: "Подробнее",
            onclick: () => openDetails(a),
          }, "Подробнее"),
        ];
        if (a.status === "firing") {
          actions.push(el("button", {
            class: "btn btn--primary btn--icon",
            title: "Отметить решённым",
            onclick: () => resolveAlert(a),
          }, "Решить"));
        }

        return el("tr", {},
          el("td", { class: "nowrap" }, fmtDateTime(a.started_at)),
          el("td", {}, a.host_name || `Хост #${a.host_id}`),
          el("td", {}, a.message || "—"),
          el("td", {}, el("span", { class: SEVERITY_CLASS[a.severity] ?? "sev" },
            SEVERITY_LABELS[a.severity] ?? a.severity)),
          el("td", {}, el("span", { class: STATUS_CLASS[a.status] ?? "sev" },
            STATUS_LABELS[a.status] ?? a.status)),
          el("td", { class: "nowrap" }, ...actions),
        );
      }));
    }

    // ===== загрузка =====
    async function loadTab() {
      if (state.loading) return;
      state.loading = true;
      errorBox.hidden = true;
      renderTable();
      try {
        const data = await api.get("/alerts", { status: state.tab });
        state.items = Array.isArray(data?.items) ? data.items : [];
      } catch (e) {
        errorBox.replaceChildren(
          describeError(e, "Не удалось загрузить уведомления"), " ",
          el("button", {
            class: "btn btn--secondary",
            style: "margin-left:12px",
            onclick: () => loadTab(),
          }, "Повторить"),
        );
        errorBox.hidden = false;
      } finally {
        state.loading = false;
        renderTable();
      }
    }

    async function loadFiringCount() {
      try {
        const data = await api.get("/alerts", { status: "firing" });
        state.firingCount = Array.isArray(data?.items) ? data.items.length : 0;
      } catch {
        // счётчик необязателен — ошибку не показываем
      }
      renderTabs();
    }

    function switchTab(tab) {
      if (state.tab === tab) return;
      state.tab = tab;
      state.items = [];
      renderTabs();
      renderTable();
      loadTab();
    }

    // ===== детали =====
    function openDetails(alert) {
      state.detail = alert;
      modalTitle.textContent = `Уведомление #${alert.id}`;
      detailsBody.replaceChildren(
        detailRow("Хост", alert.host_name || `Хост #${alert.host_id}`),
        detailRow("Тип", KIND_LABELS[alert.kind] ?? alert.kind),
        detailRow("Статус", STATUS_LABELS[alert.status] ?? alert.status),
        detailRow("Важность", SEVERITY_LABELS[alert.severity] ?? alert.severity),
        detailRow("Возникло", fmtDateTime(alert.started_at)),
        detailRow("Решено", alert.resolved_at ? fmtDateTime(alert.resolved_at) : "—"),
        detailRow("Описание", alert.message || "—"),
      );
      modalResolveBtn.hidden = alert.status !== "firing";
      modalResolveBtn.disabled = false;
      modalResolveBtn.onclick = () => resolveAlert(alert);
      modal.hidden = false;
    }

    function detailRow(label, value) {
      return el("div", { class: "alert-details__row" },
        el("div", { class: "alert-details__label" }, label),
        el("div", { class: "alert-details__value" }, value),
      );
    }

    function closeModal() {
      modal.hidden = true;
      state.detail = null;
    }

    // ===== ручное решение =====
    async function resolveAlert(alert) {
      if (state.resolving) return;
      if (!confirm(`Отметить уведомление #${alert.id} как решённое?`)) return;

      state.resolving = true;
      modalResolveBtn.disabled = true;
      try {
        await api.post(`/alerts/${alert.id}/resolve`);
        toast("Уведомление отмечено как решённое", "info");
        closeModal();
        await Promise.all([loadTab(), loadFiringCount()]);
      } catch (e) {
        toast(describeError(e, "Не удалось отметить уведомление решённым"), "error");
        modalResolveBtn.disabled = false;
      } finally {
        state.resolving = false;
      }
    }

    // ===== старт =====
    renderTabs();
    renderTable();
    (async () => {
      await Promise.all([loadTab(), loadFiringCount()]);
    })();
  },
};
