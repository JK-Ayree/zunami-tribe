import { api, registerMock, ApiError } from "./api.js";
import { el, toast } from "./ui.js";

// ---------- моки для ?mock ----------
const mockHosts = [
  { id: 1, name: "lab-server-01", description: "Учебный стенд 1", status: "online",  last_seen_at: null },
  { id: 2, name: "db-01",          description: "Postgres",         status: "offline", last_seen_at: null },
];
let mockNextId = 3;

registerMock("GET", "/hosts", () => ({
  items: mockHosts.map((h) => ({ ...h })),
  total: mockHosts.length,
}));

registerMock("POST", "/hosts", ({ body }) => {
  const name = String(body?.name ?? "").trim();
  if (!name) throw new ApiError("validation_error", "Название обязательно", 400);
  if (mockHosts.some((h) => h.name === name)) {
    throw new ApiError("conflict", "Хост с таким именем уже существует", 409);
  }
  const host = {
    id: mockNextId++,
    name,
    description: body?.description ?? null,
    status: "unknown",
    last_seen_at: null,
    api_token: `tok_${Math.random().toString(36).slice(2, 12)}`,
  };
  mockHosts.push(host);
  return host;
});

registerMock("DELETE", "/hosts/1", () => {
  const idx = mockHosts.findIndex((h) => h.id === 1);
  if (idx === -1) throw new ApiError("not_found", "Хост не найден", 404);
  mockHosts.splice(idx, 1);
  return { ok: true };
});

// ---------- утилиты ----------
function statusClass(status) {
  const s = String(status || "").toLowerCase();
  if (s === "online")  return "host-status host-status--online";
  if (s === "offline") return "host-status host-status--offline";
  return "host-status host-status--unknown";
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = el("textarea", { style: "position:fixed;opacity:0" });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  try { document.execCommand("copy"); } finally { ta.remove(); }
}

function describeError(e, fallback) {
  if (e instanceof ApiError) {
    if (e.status === 409) return "Хост с таким именем уже существует.";
    if (e.status === 400) return e.message || "Проверьте введённые данные.";
    if (e.status === 404) return "Хост не найден.";
    if (e.code === "NETWORK") return "Нет связи с сервером. Проверьте подключение и повторите.";
    if (e.status >= 500) return "Сервер недоступен. Попробуйте позже.";
    return e.message || fallback;
  }
  return fallback;
}

// ---------- view ----------
export const view = {
  id: "hosts",
  title: "Хосты",
  group: "monitoring",
  order: 20,

  mount(root) {
    const state = { items: [], loading: false };

    // ====== header ======
    const addBtn = el("button", {
      class: "btn btn--primary",
      onclick: () => openModal(),
    }, "Добавить хост");

    const header = el(
      "header", { class: "hosts-page__header" },
      el("h2", { class: "hosts-page__title" }, "Хосты"),
      addBtn,
    );

    // ====== error / success ======
    const errorBox = el("div", { class: "error-box", hidden: true });

    const successText = el("div", { class: "hosts-success__text" },
      "Сохраните токен — он нужен для настройки агента.");
    const successToken = el("code", { class: "hosts-success__token" });
    const copyBtn = el("button", {
      class: "btn btn--secondary",
      type: "button",
    }, "Скопировать");
    const successBox = el(
      "div", { class: "hosts-success", hidden: true },
      successText,
      el("div", { class: "hosts-success__row" }, successToken, copyBtn),
    );

    // ====== таблица ======
    const tbody = el("tbody");
    const table = el(
      "table", { class: "table hosts-table" },
      el("thead", {}, el("tr", {},
        ["Название", "Описание", "Статус", "Действия"].map((h) => el("th", {}, h)),
      )),
      tbody,
    );
    const card = el("div", { class: "card hosts-card" }, table);

    // ====== модалка ======
    const nameInput = el("input", {
      class: "form__input",
      type: "text",
      maxlength: "100",
      placeholder: "Например, lab-server-01",
      required: true,
    });
    const descInput = el("textarea", {
      class: "form__textarea",
      maxlength: "500",
      placeholder: "Необязательно",
    });
    const formError = el("div", { class: "form__error", hidden: true });

    const submitBtn = el("button", { class: "btn btn--primary", type: "submit" }, "Создать");
    const cancelBtn = el("button", {
      class: "btn btn--secondary",
      type: "button",
      onclick: () => closeModal(),
    }, "Отмена");

    const form = el(
      "form", { class: "form", onsubmit: onSubmit },
      el("label", { class: "form__field" },
        el("span", { class: "form__label" }, "Название *"),
        nameInput,
      ),
      el("label", { class: "form__field" },
        el("span", { class: "form__label" }, "Описание"),
        descInput,
      ),
      formError,
      el("div", { class: "form__actions" }, cancelBtn, submitBtn),
    );

    const modal = el(
      "div", { class: "modal", hidden: true },
      el("div", { class: "modal__card" },
        el("button", {
          class: "modal__close",
          type: "button",
          "aria-label": "Закрыть",
          onclick: () => closeModal(),
        }, "×"),
        el("h3", { class: "modal__title" }, "Добавить хост"),
        form,
      ),
    );

    // ====== сборка ======
    root.append(
      el("section", { class: "hosts-page" },
        header,
        errorBox,
        successBox,
        card,
        modal,
      ),
    );

    // ====== рендер ======
    function render() {
      addBtn.disabled = state.loading;

      if (!state.items.length) {
        tbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 4, class: "empty" },
            "Хостов пока нет, добавьте первый")),
        );
        return;
      }

      tbody.replaceChildren(...state.items.map((h) =>
        el("tr", {},
          el("td", {}, h.name),
          el("td", { class: h.description ? "" : "muted" }, h.description || "—"),
          el("td", {}, el("span", { class: statusClass(h.status) },
            h.status || "unknown")),
          el("td", { class: "nowrap" },
            el("button", {
              class: "btn btn--danger btn--icon",
              title: "Удалить хост",
              onclick: () => deleteHost(h),
            }, "🗑"),
          ),
        ),
      ));
    }

    // ====== запросы ======
    async function loadHosts() {
      if (state.loading) return;
      state.loading = true;
      addBtn.disabled = true;
      errorBox.hidden = true;
      try {
        const data = await api.get("/hosts");
        state.items = Array.isArray(data?.items) ? data.items : [];
      } catch (e) {
        errorBox.textContent = describeError(e, "Не удалось загрузить список хостов");
        errorBox.hidden = false;
      } finally {
        state.loading = false;
        render();
      }
    }

    async function onSubmit(ev) {
      ev.preventDefault();
      formError.hidden = true;

      const name = nameInput.value.trim();
      const description = descInput.value.trim();
      if (!name) {
        formError.textContent = "Укажите название хоста";
        formError.hidden = false;
        nameInput.focus();
        return;
      }

      submitBtn.disabled = true;
      try {
        const created = await api.post("/hosts", {
          name,
          description: description || undefined,
        });
        closeModal();
        if (!created?.api_token) {
          toast("Хост создан, но токен не вернулся. Сообщите администратору.", "error", 8000);
        } else {
          showToken(created.api_token);
        }
        await loadHosts();
        toast("Хост добавлен", "info");
      } catch (e) {
        formError.textContent = describeError(e, "Не удалось создать хост");
        formError.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }

    async function deleteHost(host) {
      if (!confirm(`Удалить хост «${host.name}»? Связанные данные тоже будут удалены.`)) return;
      errorBox.hidden = true;
      try {
        await api.del(`/hosts/${host.id}`);
        state.items = state.items.filter((h) => h.id !== host.id);
        render();
        toast("Хост удалён", "info");
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          toast("Хост уже удалён, список обновлён", "warning");
          await loadHosts();
        } else {
          errorBox.textContent = describeError(e, "Не удалось удалить хост");
          errorBox.hidden = false;
        }
      }
    }

    // ====== модалка ======
    function openModal() {
      nameInput.value = "";
      descInput.value = "";
      formError.hidden = true;
      successBox.hidden = true;
      modal.hidden = false;
      nameInput.focus();
    }
    function closeModal() {
      modal.hidden = true;
      formError.hidden = true;
    }

    // ====== токен ======
    function showToken(token) {
      successToken.textContent = token;
      copyBtn.textContent = "Скопировать";
      successBox.hidden = false;
      copyBtn.onclick = async () => {
        try {
          await copyText(token);
          copyBtn.textContent = "Скопировано";
          setTimeout(() => { copyBtn.textContent = "Скопировать"; }, 1500);
        } catch {
          toast("Не удалось скопировать. Выделите токен вручную.", "error");
        }
      };
    }

    // старт
    render();
    loadHosts();
  },
};
