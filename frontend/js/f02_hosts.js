import { api, registerMock } from "./api.js";
import { el, formatTime, toast } from "./ui.js";

const mockHosts = [
  {
    id: 1,
    name: "lab-server-01",
    status: "online",
    last_seen_at: "2026-12-01T10:05:00Z",
    last_metrics: { cpu_percent: 23.5, ram_percent: 61.0, disk_percent: 44.2 },
  },
  {
    id: 2,
    name: "lab-server-02",
    status: "offline",
    last_seen_at: "2026-12-01T09:50:00Z",
    last_metrics: { cpu_percent: 12.0, ram_percent: 48.0, disk_percent: 31.5 },
  },
];

registerMock("GET", "/hosts", () => ({
  items: mockHosts,
  total: mockHosts.length,
}));

registerMock("POST", "/hosts", ({ body }) => {
  const newHost = {
    id: mockHosts.length ? Math.max(...mockHosts.map((h) => h.id)) + 1 : 1,
    name: body.name,
    status: "unknown",
    last_seen_at: null,
    last_metrics: null,
  };
  mockHosts.unshift(newHost);
  return {
    id: newHost.id,
    name: newHost.name,
    description: body.description ?? "",
    api_token: `mock-token-${newHost.id}-${Date.now().toString(36)}`,
    status: "unknown",
    last_seen_at: null,
  };
});

for (const id of [1, 2]) {
  registerMock("DELETE", `/hosts/${id}`, () => {
    const idx = mockHosts.findIndex((h) => h.id === id);
    if (idx !== -1) mockHosts.splice(idx, 1);
    return { ok: true };
  });
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fallback ниже */ }
  }
  const ta = el("textarea", { style: "position:fixed;opacity:0" });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}

function fmtMetrics(m) {
  if (!m) return "Нет данных";
  return `CPU ${m.cpu_percent?.toFixed?.(1) ?? m.cpu_percent}% · RAM ${m.ram_percent?.toFixed?.(1) ?? m.ram_percent}% · Disk ${m.disk_percent?.toFixed?.(1) ?? m.disk_percent}%`;
}

export const view = {
  id: "hosts",
  title: "Хосты",
  group: "monitoring",
  order: 10,

  mount(root) {
    let destroyed = false;
    const state = {
      hosts: [],
      busy: false,
      deletingId: null,
    };

    const errorBox = el("div", { class: "error-box", hidden: true });
    const countLabel = el("span", { class: "muted" });
    const addBtn = el("button", { class: "btn btn-primary", onclick: openForm }, "Добавить хост");
    const refreshBtn = el("button", { class: "btn", onclick: loadHosts }, "Обновить");

    // --- Блок с полученным токеном после создания хоста ---
    const tokenCard = el("div", { class: "card token-card", hidden: true });

    // --- Форма создания хоста ---
    const formError = el("div", { class: "error-box", hidden: true });
    const nameInput = el("input", { type: "text", placeholder: "Например: lab-server-01", maxlength: 100 });
    const descInput = el("input", { type: "text", placeholder: "Необязательное описание", maxlength: 300 });
    const submitBtn = el("button", { type: "submit", class: "btn btn-primary" }, "Зарегистрировать");
    const cancelBtn = el("button", { type: "button", class: "btn", onclick: closeForm }, "Отмена");

    const formCard = el(
      "form",
      { class: "card form-card", hidden: true, onsubmit: handleCreate },
      el("h3", {}, "Регистрация нового хоста"),
      formError,
      el(
        "div", { class: "form-grid" },
        el("label", { class: "field" }, el("span", {}, "Название хоста *"), nameInput),
        el("label", { class: "field" }, el("span", {}, "Описание"), descInput),
      ),
      el("div", { class: "toolbar" }, submitBtn, cancelBtn),
    );

    const tbody = el("tbody");

    root.append(
      el("h2", {}, "Хосты"),
      el("div", { class: "toolbar" }, addBtn, refreshBtn, countLabel),
      errorBox,
      tokenCard,
      formCard,
      el(
        "table", { class: "table" },
        el(
          "thead", {},
          el("tr", {}, ["ID", "Название", "Статус", "Последняя активность", "Последние метрики", "Действия"].map((h) => el("th", {}, h))),
        ),
        tbody,
      ),
    );

    function statusClass(status) {
      if (status === "online") return "sev sev-online";
      if (status === "offline") return "sev sev-offline";
      return "sev sev-unknown";
    }

    function openForm() {
      formError.hidden = true;
      nameInput.value = "";
      descInput.value = "";
      formCard.hidden = false;
      nameInput.focus();
    }

    function closeForm() {
      formCard.hidden = true;
      formError.hidden = true;
    }

    function showToken(created) {
      const tokenVal = created.api_token;
      const copyTokenBtn = el(
        "button",
        {
          class: "btn btn-sm btn-primary",
          onclick: async () => {
            const ok = await copyText(tokenVal);
            toast(ok ? "API-токен скопирован" : "Не удалось скопировать, выделите вручную", ok ? "info" : "warning");
          },
        },
        "Скопировать токен",
      );
      const closeTokenBtn = el(
        "button",
        { class: "btn btn-sm", onclick: () => { tokenCard.hidden = true; } },
        "Скрыть",
      );

      tokenCard.hidden = false;
      tokenCard.replaceChildren(
        el(
          "div", { class: "toolbar", style: "justify-content:space-between" },
          el("strong", {}, `Хост «${created.name}» зарегистрирован (ID: ${created.id})`),
          closeTokenBtn,
        ),
        el("p", { class: "muted", style: "margin:4px 0 8px" }, "Сохраните API-токен для агента — в списке хостов он повторно не показывается:"),
        el(
          "div", { class: "toolbar" },
          el("code", { class: "token-code" }, tokenVal),
          copyTokenBtn,
        ),
      );
    }

    function render() {
      countLabel.textContent = `Всего хостов: ${state.hosts.length}`;

      if (!state.hosts.length) {
        tbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 6, class: "empty" }, "Зарегистрированных хостов пока нет.")),
        );
        return;
      }

      tbody.replaceChildren(
        ...state.hosts.map((host) =>
          el(
            "tr", {},
            el("td", {}, String(host.id)),
            el("td", {}, host.name),
            el("td", {}, el("span", { class: statusClass(host.status) }, host.status)),
            el("td", { class: "nowrap" }, host.last_seen_at ? formatTime(host.last_seen_at) : "Нет данных"),
            el("td", { class: "muted" }, fmtMetrics(host.last_metrics)),
            el(
              "td", {},
              el(
                "button",
                {
                  class: "btn btn-sm btn-danger",
                  disabled: state.deletingId === host.id,
                  onclick: () => deleteHost(host),
                },
                "Удалить",
              ),
            ),
          ),
        ),
      );
    }

    async function handleCreate(e) {
      e.preventDefault();
      if (state.busy) return;

      const name = nameInput.value.trim();
      if (!name) {
        formError.textContent = "Введите название хоста";
        formError.hidden = false;
        return;
      }

      const description = descInput.value.trim();
      const payload = description ? { name, description } : { name };

      state.busy = true;
      submitBtn.disabled = true;
      formError.hidden = true;

      try {
        const created = await api.post("/hosts", payload);
        if (destroyed) return;
        closeForm();
        showToken(created);
        toast(`Хост «${created.name}» создан`);
        await loadHosts();
      } catch (err) {
        if (destroyed) return;
        formError.textContent = err.message || "Не удалось создать хост";
        formError.hidden = false;
      } finally {
        state.busy = false;
        submitBtn.disabled = false;
      }
    }

    async function deleteHost(host) {
      if (state.deletingId != null) return;
      if (!confirm(`Удалить хост «${host.name}»?\nТакже удалятся его метрики, привязанные правила и уведомления.`)) {
        return;
      }

      state.deletingId = host.id;
      render();
      try {
        await api.del(`/hosts/${host.id}`);
        if (destroyed) return;
        toast(`Хост «${host.name}» удалён`);
        await loadHosts();
      } catch (err) {
        if (destroyed) return;
        toast(`Ошибка удаления: ${err.message}`, "error");
      } finally {
        state.deletingId = null;
        if (!destroyed) render();
      }
    }

    async function loadHosts() {
      errorBox.hidden = true;
      try {
        const res = await api.get("/hosts");
        if (destroyed) return;
        state.hosts = res?.items ?? [];
        render();
      } catch (err) {
        if (destroyed) return;
        errorBox.textContent = `Не удалось загрузить хосты: ${err.message}`;
        errorBox.hidden = false;
      }
    }

    loadHosts();

    this._cleanup = () => { destroyed = true; };
  },

  unmount() {
    this._cleanup?.();
  },
};