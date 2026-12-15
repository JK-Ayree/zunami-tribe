import { api, registerMock } from "./api.js";
import { el, toast } from "./ui.js";

const METRIC_LABELS = {
  cpu_percent: "CPU (%)",
  ram_percent: "RAM (%)",
  disk_percent: "Диск (%)",
};

const SEVERITY_LABELS = {
  low: "Низкая",
  medium: "Средняя",
  high: "Высокая",
};

// Моки для режима ?mock (GET /hosts регистрирует f02_hosts.js)
registerMock("GET", "/alert-rules", () => ({
  items: [
    {
      id: 1,
      name: "Высокая загрузка CPU",
      host_id: null,
      metric: "cpu_percent",
      operator: ">",
      threshold: 80,
      severity: "high",
      is_enabled: true,
    },
    {
      id: 2,
      name: "Мало памяти",
      host_id: 1,
      metric: "ram_percent",
      operator: ">",
      threshold: 90,
      severity: "medium",
      is_enabled: false,
    },
  ],
  total: 2,
}));

registerMock("POST", "/alert-rules", ({ body }) => ({
  id: Date.now(),
  ...body,
  is_enabled: true,
}));

export const view = {
  id: "alert-rules",
  title: "Правила алертов",
  group: "monitoring",
  order: 40,

  mount(root) {
    let destroyed = false;
    const state = {
      rules: [],
      hosts: [],
      editingRule: null, // null = создание, объект = редактирование
      formOpen: false,
      busy: false,
    };

    const errorBox = el("div", { class: "error-box", hidden: true });
    const countLabel = el("span", { class: "muted" });
    const createBtn = el("button", { class: "btn btn-primary", onclick: () => openForm(null) }, "Создать правило");
    const refreshBtn = el("button", { class: "btn", onclick: () => loadAll() }, "Обновить");

    // Форма создания / редактирования 
    const formTitle = el("h3", {});
    const formError = el("div", { class: "error-box", hidden: true });

    const nameInput = el("input", { type: "text", placeholder: "Например: Высокая загрузка CPU", maxlength: 200 });
    const hostSelect = el("select");
    const metricSelect = el(
      "select", {},
      Object.entries(METRIC_LABELS).map(([val, label]) => el("option", { value: val }, label)),
    );
    const operatorSelect = el(
      "select", {},
      el("option", { value: ">" }, "Больше (>)"),
      el("option", { value: "<" }, "Меньше (<)"),
    );
    const thresholdInput = el("input", { type: "number", min: 0, max: 100, step: "any", placeholder: "0–100" });
    const severitySelect = el(
      "select", {},
      Object.entries(SEVERITY_LABELS).map(([val, label]) => el("option", { value: val }, label)),
    );
    const enabledCheck = el("input", { type: "checkbox" });
    const enabledField = el("label", { class: "checkbox-row" }, enabledCheck, " Правило включено");

    const saveBtn = el("button", { type: "submit", class: "btn btn-primary" }, "Сохранить");
    const cancelBtn = el("button", { type: "button", class: "btn", onclick: closeForm }, "Отмена");

    const formCard = el(
      "form",
      { class: "card form-card", hidden: true, onsubmit: handleSubmit },
      formTitle,
      formError,
      el(
        "div", { class: "form-grid" },
        el("label", { class: "field" }, el("span", {}, "Название правила"), nameInput),
        el("label", { class: "field" }, el("span", {}, "Хост"), hostSelect),
        el("label", { class: "field" }, el("span", {}, "Метрика"), metricSelect),
        el("label", { class: "field" }, el("span", {}, "Условие"), operatorSelect),
        el("label", { class: "field" }, el("span", {}, "Порог (%)"), thresholdInput),
        el("label", { class: "field" }, el("span", {}, "Важность"), severitySelect),
      ),
      enabledField,
      el("div", { class: "toolbar" }, saveBtn, cancelBtn),
    );

    const tbody = el("tbody");

    root.append(
      el("h2", {}, "Правила мониторинга"),
      el("div", { class: "toolbar" }, createBtn, refreshBtn, countLabel),
      errorBox,
      formCard,
      el(
        "table", { class: "table" },
        el(
          "thead", {},
          el(
            "tr", {},
            ["Название", "Хост", "Условие", "Важность", "Статус", "Действия"].map((h) => el("th", {}, h)),
          ),
        ),
        tbody,
      ),
    );

    function hostLabel(hostId) {
      if (hostId === null || hostId === undefined) return "Все хосты";
      const found = state.hosts.find((h) => h.id === hostId);
      return found ? found.name : `Хост #${hostId}`;
    }

    function renderHostOptions(selectedId) {
      hostSelect.replaceChildren(
        el("option", { value: "" }, "Все хосты"),
        ...state.hosts.map((h) => el("option", { value: String(h.id) }, `${h.name} (#${h.id})`)),
      );
      hostSelect.value = selectedId == null ? "" : String(selectedId);
    }

    function openForm(rule) {
      state.editingRule = rule;
      state.formOpen = true;
      formError.hidden = true;
      formCard.hidden = false;

      renderHostOptions(rule ? rule.host_id : null);

      if (rule) {
        formTitle.textContent = `Редактирование правила #${rule.id}`;
        nameInput.value = rule.name;
        metricSelect.value = rule.metric;
        operatorSelect.value = rule.operator;
        thresholdInput.value = String(rule.threshold);
        severitySelect.value = rule.severity;
        enabledCheck.checked = Boolean(rule.is_enabled);
        enabledField.hidden = false;
      } else {
        formTitle.textContent = "Новое правило мониторинга";
        nameInput.value = "";
        metricSelect.value = "cpu_percent";
        operatorSelect.value = ">";
        thresholdInput.value = "80";
        severitySelect.value = "high";
        enabledCheck.checked = true;
        enabledField.hidden = true; // При POST сервер сам ставит is_enabled: true (F8 §3)
      }
      nameInput.focus();
    }

    function closeForm() {
      state.formOpen = false;
      state.editingRule = null;
      formCard.hidden = true;
      formError.hidden = true;
    }

    function renderTable() {
      countLabel.textContent = `Всего правил: ${state.rules.length}`;

      if (!state.rules.length) {
        tbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 6, class: "empty" }, "Правил мониторинга пока нет.")),
        );
        return;
      }

      tbody.replaceChildren(
        ...state.rules.map((rule) => {
          const toggleBtn = el(
            "button",
            {
              class: `btn btn-sm ${rule.is_enabled ? "btn-on" : ""}`,
              onclick: () => toggleRule(rule),
            },
            rule.is_enabled ? "Включено" : "Выключено",
          );
          const editBtn = el("button", { class: "btn btn-sm", onclick: () => openForm(rule) }, "Изменить");
          const delBtn = el("button", { class: "btn btn-sm btn-danger", onclick: () => deleteRule(rule) }, "Удалить");

          return el(
            "tr",
            { class: rule.is_enabled ? "" : "row-disabled" },
            el("td", {}, rule.name),
            el("td", {}, hostLabel(rule.host_id)),
            el("td", { class: "nowrap" }, `${METRIC_LABELS[rule.metric] ?? rule.metric} ${rule.operator} ${rule.threshold}%`),
            el("td", {}, el("span", { class: `sev sev-${rule.severity}` }, SEVERITY_LABELS[rule.severity] ?? rule.severity)),
            el("td", {}, toggleBtn),
            el("td", { class: "nowrap actions-cell" }, editBtn, " ", delBtn),
          );
        }),
      );
    }

    async function handleSubmit(e) {
      e.preventDefault();
      if (state.busy) return;

      const name = nameInput.value.trim();
      if (!name) {
        formError.textContent = "Введите название правила";
        formError.hidden = false;
        return;
      }

      const rawThreshold = thresholdInput.value.trim().replace(",", ".");
      const threshold = Number(rawThreshold);
      if (rawThreshold === "" || Number.isNaN(threshold) || threshold < 0 || threshold > 100) {
        formError.textContent = "Порог должен быть числом от 0 до 100";
        formError.hidden = false;
        return;
      }

      const payload = {
        name,
        host_id: hostSelect.value === "" ? null : Number(hostSelect.value),
        metric: metricSelect.value,
        operator: operatorSelect.value,
        threshold,
        severity: severitySelect.value,
      };

      state.busy = true;
      saveBtn.disabled = true;
      formError.hidden = true;

      try {
        if (state.editingRule) {
          // F8 §5: PUT требует полный объект правила, включая is_enabled
          await api.put(`/alert-rules/${state.editingRule.id}`, {
            ...payload,
            is_enabled: enabledCheck.checked,
          });
          toast("Правило обновлено");
        } else {
          await api.post("/alert-rules", payload);
          toast("Правило создано");
        }
        closeForm();
        await loadAll();
      } catch (err) {
        formError.textContent = err.message || "Не удалось сохранить правило";
        formError.hidden = false;
      } finally {
        state.busy = false;
        saveBtn.disabled = false;
      }
    }

    async function toggleRule(rule) {
      if (state.busy) return;
      state.busy = true;
      try {
        // передаём весь объект целиком с новым is_enabled
        await api.put(`/alert-rules/${rule.id}`, {
          name: rule.name,
          host_id: rule.host_id,
          metric: rule.metric,
          operator: rule.operator,
          threshold: rule.threshold,
          severity: rule.severity,
          is_enabled: !rule.is_enabled,
        });
        toast(!rule.is_enabled ? "Правило включено" : "Правило выключено");
        await loadAll();
      } catch (err) {
        toast(`Ошибка: ${err.message}`, "error");
      } finally {
        state.busy = false;
      }
    }

    async function deleteRule(rule) {
      if (state.busy) return;
      if (!confirm(`Удалить правило «${rule.name}»?`)) return;
      state.busy = true;
      try {
        await api.del(`/alert-rules/${rule.id}`);
        if (state.editingRule?.id === rule.id) closeForm();
        toast("Правило удалено");
        await loadAll();
      } catch (err) {
        toast(`Ошибка удаления: ${err.message}`, "error");
      } finally {
        state.busy = false;
      }
    }

    async function loadAll() {
      errorBox.hidden = true;
      try {
        const [rulesRes, hostsRes] = await Promise.all([
          api.get("/alert-rules"),
          api.get("/hosts").catch(() => ({ items: [] })),
        ]);
        if (destroyed) return;
        state.rules = rulesRes?.items ?? [];
        state.hosts = hostsRes?.items ?? [];
        renderTable();
      } catch (err) {
        if (destroyed) return;
        errorBox.textContent = `Не удалось загрузить правила: ${err.message}`;
        errorBox.hidden = false;
      }
    }

    loadAll();

    this._cleanup = () => { destroyed = true; };
  },

  unmount() {
    this._cleanup?.();
  },
};