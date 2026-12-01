import { api, registerMock } from "./api.js";
import { el, formatTime } from "./ui.js";

const PAGE = 50;
const REFRESH_MS = 5000;
const SEVERITIES = ["info", "warning", "critical"];

registerMock("GET", "/events", ({ params }) => {
  const all = [
    { id: 4, ts: "2026-12-01T10:07:00Z", host_id: 1, severity: "critical", source: "alerts", message: "CPU 97% на web-01" },
    { id: 3, ts: "2026-12-01T10:05:00Z", host_id: 2, severity: "warning", source: "alerts", message: "RAM 85% на db-01" },
    { id: 2, ts: "2026-12-01T10:01:00Z", host_id: 1, severity: "info", source: "system", message: "Хост web-01 снова online" },
    { id: 1, ts: "2026-12-01T10:00:00Z", host_id: null, severity: "info", source: "system", message: "Сервис запущен" },
  ];
  const items = all.filter((e) => !params.severity || e.severity === params.severity);
  return { items, total: items.length };
});

let timer = null;

function row(e) {
  return el(
    "tr", {},
    el("td", { class: "nowrap" }, formatTime(e.ts)),
    el("td", {}, el("span", { class: `sev sev-${e.severity}` }, e.severity)),
    el("td", {}, e.host_id != null ? `#${e.host_id}` : "—"),  // имя хоста подключим, когда будет F2
    el("td", { class: "muted" }, e.source),
    el("td", {}, e.message),
  );
}

export const view = {
  id: "events",
  title: "События",
  group: "monitoring",
  order: 30,

  mount(root) {
    const state = { severity: "", items: [], total: 0, loading: false };

    const select = el(
      "select", { onchange: (e) => { state.severity = e.target.value; load(true); } },
      el("option", { value: "" }, "Все уровни"),
      SEVERITIES.map((s) => el("option", { value: s }, s)),
    );
    const auto = el("input", {
      type: "checkbox", checked: true,
      onchange: (e) => (e.target.checked ? startTimer() : stopTimer()),
    });
    const refresh = el("button", { class: "btn", onclick: () => load(true) }, "Обновить");
    const status = el("span", { class: "muted" });
    const errorBox = el("div", { class: "error-box", hidden: true });
    const tbody = el("tbody");
    const more = el("button", { class: "btn", onclick: () => load(false) }, "Показать ещё");

    root.append(
      el("h2", {}, "События"),
      el("div", { class: "toolbar" }, select, refresh, el("label", {}, auto, " автообновление"), status),
      errorBox,
      el(
        "table", { class: "table" },
        el("thead", {}, el("tr", {}, ["Время", "Уровень", "Хост", "Источник", "Сообщение"].map((h) => el("th", {}, h)))),
        tbody,
      ),
      el("div", { class: "toolbar" }, more),
    );

    function render() {
      tbody.replaceChildren(
        ...(state.items.length
          ? state.items.map(row)
          : [el("tr", {}, el("td", { colspan: 5, class: "empty" }, "Событий пока нет"))]),
      );
      status.textContent = `Показано ${state.items.length} из ${state.total}`;
      more.hidden = state.items.length >= state.total;
    }

    async function load(reset) {
      if (state.loading) return;
      state.loading = true;
      try {
        const data = await api.get("/events", {
          severity: state.severity,
          limit: PAGE,
          offset: reset ? 0 : state.items.length,
        });
        state.items = reset ? data.items : state.items.concat(data.items);
        state.total = data.total;
        errorBox.hidden = true;
        render();
      } catch (e) {
        errorBox.textContent = `Не удалось загрузить события: ${e.message}`;
        errorBox.hidden = false;
      } finally {
        state.loading = false;
      }
    }

    function startTimer() { stopTimer(); timer = setInterval(() => load(true), REFRESH_MS); }
    function stopTimer() { clearInterval(timer); timer = null; }

    load(true);
    startTimer();
  },

  unmount() {
    clearInterval(timer);
    timer = null;
  },
};