import { api, registerMock } from "./api.js";
import { el, formatTime, toast } from "./ui.js";

const REFRESH_MS = 10000;

const SEVERITY_LABELS = {
  low: "Низкая",
  medium: "Средняя",
  high: "Высокая",
};

const KIND_LABELS = {
  threshold: "Нарушение порога (F8)",
  offline: "Хост недоступен (> 30 с)",
};

const STATUS_LABELS = {
  firing: "Активно",
  resolved: "Решено",
};

// Моки для режима ?mock (кнопка «Отметить решённым» тоже работает в памяти)
const mockAlerts = [
  {
    id: 1,
    host_id: 1,
    host_name: "lab-server-01",
    rule_id: 2,
    kind: "threshold",
    status: "firing",
    message: "CPU выше установленного порога: 85% (порог 80%)",
    severity: "high",
    started_at: "2026-12-01T10:05:00Z",
    resolved_at: null,
  },
  {
    id: 2,
    host_id: 2,
    host_name: "lab-server-02",
    rule_id: null,
    kind: "offline",
    status: "firing",
    message: "Хост не отправляет метрики более 30 секунд",
    severity: "high",
    started_at: "2026-12-01T10:02:00Z",
    resolved_at: null,
  },
  {
    id: 3,
    host_id: 1,
    host_name: "lab-server-01",
    rule_id: 1,
    kind: "threshold",
    status: "resolved",
    message: "RAM выше установленного порога: 91% (порог 90%)",
    severity: "medium",
    started_at: "2026-12-01T09:40:00Z",
    resolved_at: "2026-12-01T09:45:00Z",
  },
];

registerMock("GET", "/alerts", ({ params }) => {
  const items = mockAlerts.filter((a) => !params.status || a.status === params.status);
  return { items, total: items.length };
});

for (const id of [1, 2, 3]) {
  registerMock("POST", `/alerts/${id}/resolve`, () => {
    const found = mockAlerts.find((a) => a.id === id);
    if (found) {
      found.status = "resolved";
      found.resolved_at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    }
    return { ok: true };
  });
}

let timer = null;

export const view = {
  id: "alerts",
  title: "Уведомления",
  group: "monitoring",
  order: 50,

  mount(root) {
    let destroyed = false;
    const state = {
      tab: "firing", // "firing" | "resolved"
      firing: [],
      resolved: [],
      selectedId: null,
      loading: false,
      resolvingId: null,
    };

    const tabActiveBtn = el("button", { class: "tab active", onclick: () => switchTab("firing") }, "Активные (0)");
    const tabHistoryBtn = el("button", { class: "tab", onclick: () => switchTab("resolved") }, "История (0)");
    const autoCheck = el("input", {
      type: "checkbox",
      checked: true,
      onchange: (e) => (e.target.checked ? startTimer() : stopTimer()),
    });
    const refreshBtn = el("button", { class: "btn", onclick: () => loadAll() }, "Обновить");
    const errorBox = el("div", { class: "error-box", hidden: true });
    const tbody = el("tbody");
    const detailBox = el("div", { class: "card", hidden: true });

    root.append(
      el("h2", {}, "Уведомления"),
      el(
        "div", { class: "toolbar" },
        el("div", { class: "tabs" }, tabActiveBtn, tabHistoryBtn),
        refreshBtn,
        el("label", {}, autoCheck, " автообновление"),
      ),
      errorBox,
      detailBox,
      el(
        "table", { class: "table" },
        el(
          "thead", {},
          el(
            "tr", {},
            ["Время", "Хост", "Проблема", "Важность", "Статус", "Действия"].map((h) => el("th", {}, h)),
          ),
        ),
        tbody,
      ),
    );

    function currentList() {
      return state.tab === "firing" ? state.firing : state.resolved;
    }

    function allAlerts() {
      return [...state.firing, ...state.resolved];
    }

    function switchTab(tab) {
      state.tab = tab;
      tabActiveBtn.classList.toggle("active", tab === "firing");
      tabHistoryBtn.classList.toggle("active", tab === "resolved");
      render();
    }

    function renderDetails() {
      const alert = allAlerts().find((a) => a.id === state.selectedId);
      if (!alert) {
        detailBox.hidden = true;
        return;
      }

      detailBox.hidden = false;
      const ruleText =
        alert.kind === "offline"
          ? "Контроль доступности (30 с)"
          : alert.rule_id != null
            ? `Правило #${alert.rule_id}`
            : "Правило было удалено";

      const actionButtons = [
        el("button", { class: "btn btn-sm", onclick: () => { state.selectedId = null; renderDetails(); } }, "Закрыть"),
      ];
      if (alert.status === "firing") {
        actionButtons.unshift(
          el(
            "button",
            {
              class: "btn btn-sm btn-primary",
              disabled: state.resolvingId === alert.id,
              onclick: () => resolveAlert(alert),
            },
            "Отметить решённым",
          ),
        );
      }

      detailBox.replaceChildren(
        el(
          "div", { class: "toolbar", style: "justify-content:space-between" },
          el("strong", {}, `Уведомление #${alert.id} — ${alert.host_name}`),
          el("div", { class: "actions-cell" }, ...actionButtons),
        ),
        el(
          "div", { class: "detail-grid" },
          el("div", {}, el("span", { class: "muted" }, "Статус: "), el("span", { class: `sev sev-${alert.status === "firing" ? "high" : "online"}` }, STATUS_LABELS[alert.status] ?? alert.status)),
          el("div", {}, el("span", { class: "muted" }, "Важность: "), el("span", { class: `sev sev-${alert.severity}` }, SEVERITY_LABELS[alert.severity] ?? alert.severity)),
          el("div", {}, el("span", { class: "muted" }, "Тип: "), KIND_LABELS[alert.kind] ?? alert.kind),
          el("div", {}, el("span", { class: "muted" }, "Источник: "), ruleText),
          el("div", {}, el("span", { class: "muted" }, "Возникло: "), formatTime(alert.started_at)),
          el("div", {}, el("span", { class: "muted" }, "Решено: "), alert.resolved_at ? formatTime(alert.resolved_at) : "—"),
        ),
        el("div", { class: "detail-msg" }, el("span", { class: "muted" }, "Описание: "), alert.message),
      );
    }

    function render() {
      tabActiveBtn.textContent = `Активные (${state.firing.length})`;
      tabHistoryBtn.textContent = `История (${state.resolved.length})`;

      const items = currentList();
      if (!items.length) {
        const msg = state.tab === "firing" ? "Активных уведомлений сейчас нет." : "История уведомлений пока пуста.";
        tbody.replaceChildren(el("tr", {}, el("td", { colspan: 6, class: "empty" }, msg)));
        renderDetails();
        return;
      }

      tbody.replaceChildren(
        ...items.map((alert) => {
          const detailsBtn = el(
            "button",
            {
              class: "btn btn-sm",
              onclick: () => {
                state.selectedId = state.selectedId === alert.id ? null : alert.id;
                renderDetails();
              },
            },
            state.selectedId === alert.id ? "Скрыть" : "Подробнее",
          );

          const actions = [detailsBtn];
          if (alert.status === "firing") {
            actions.push(
              el(
                "button",
                {
                  class: "btn btn-sm btn-primary",
                  disabled: state.resolvingId === alert.id,
                  onclick: () => resolveAlert(alert),
                },
                "Отметить решённым",
              ),
            );
          }

          return el(
            "tr", {},
            el("td", { class: "nowrap" }, formatTime(alert.started_at)),
            el("td", {}, alert.host_name),
            el("td", {}, alert.message),
            el("td", {}, el("span", { class: `sev sev-${alert.severity}` }, SEVERITY_LABELS[alert.severity] ?? alert.severity)),
            el("td", {}, el("span", { class: `sev sev-${alert.status === "firing" ? "high" : "online"}` }, STATUS_LABELS[alert.status] ?? alert.status)),
            el("td", { class: "nowrap actions-cell" }, ...actions),
          );
        }),
      );

      renderDetails();
    }

    async function resolveAlert(alert) {
      if (state.resolvingId != null) return;
      state.resolvingId = alert.id;
      render();
      try {
        await api.post(`/alerts/${alert.id}/resolve`);
        toast(`Уведомление #${alert.id} отмечено решённым`);
        await loadAll();
      } catch (err) {
        toast(`Ошибка: ${err.message}`, "error");
      } finally {
        state.resolvingId = null;
        if (!destroyed) render();
      }
    }

    async function loadAll() {
      if (state.loading) return;
      state.loading = true;
      try {
        const [firingRes, resolvedRes] = await Promise.all([
          api.get("/alerts", { status: "firing" }),
          api.get("/alerts", { status: "resolved" }),
        ]);
        if (destroyed) return;
        state.firing = firingRes?.items ?? [];
        state.resolved = resolvedRes?.items ?? [];
        errorBox.hidden = true;
        render();
      } catch (err) {
        if (destroyed) return;
        errorBox.textContent = `Не удалось загрузить уведомления: ${err.message}`;
        errorBox.hidden = false;
      } finally {
        state.loading = false;
      }
    }

    function startTimer() {
      stopTimer();
      timer = setInterval(loadAll, REFRESH_MS);
    }

    function stopTimer() {
      clearInterval(timer);
      timer = null;
    }

    loadAll();
    startTimer();

    this._cleanup = () => {
      destroyed = true;
      stopTimer();
    };
  },

  unmount() {
    this._cleanup?.();
  },
};