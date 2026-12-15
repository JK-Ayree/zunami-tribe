import { api, registerMock, ApiError } from "./api.js";
import { el, toast } from "./ui.js";

// ---------- моки для ?mock ----------
let mockRules = [
  { id: 1, name: "Высокая загрузка CPU", host_id: null, metric: "cpu_percent", operator: ">", threshold: 80, severity: "high", is_enabled: true },
  { id: 2, name: "Заполнение диска",     host_id: 2,    metric: "disk_percent", operator: ">", threshold: 90, severity: "medium", is_enabled: false },
];
let mockNextRuleId = 3;

const mockHosts = [
  { id: 1, name: "lab-server-01" },
  { id: 2, name: "db-01" },
];

function registerRuleMocks(rule) {
  registerMock("PUT", `/alert-rules/${rule.id}`, ({ body }) => {
    const idx = mockRules.findIndex((r) => r.id === rule.id);
    if (idx === -1) throw new ApiError("not_found", "Правило не найдено", 404);
    mockRules[idx] = { ...mockRules[idx], ...body, id: rule.id };
    return { ...mockRules[idx] };
  });
  registerMock("DELETE", `/alert-rules/${rule.id}`, () => {
    const idx = mockRules.findIndex((r) => r.id === rule.id);
    if (idx === -1) throw new ApiError("not_found", "Правило не найдено", 404);
    mockRules.splice(idx, 1);
    return { ok: true };
  });
}

registerMock("GET", "/alert-rules", () => ({
  items: mockRules.map((r) => ({ ...r })),
  total: mockRules.length,
}));
registerMock("GET", "/hosts", () => ({
  items: mockHosts.map((h) => ({ ...h })),
  total: mockHosts.length,
}));
registerMock("POST", "/alert-rules", ({ body }) => {
  const name = String(body?.name ?? "").trim();
  if (!name) throw new ApiError("validation_error", "Название обязательно", 400);
  const th = Number(body?.threshold);
  if (body?.threshold == null || isNaN(th) || th < 0 || th > 100) {
    throw new ApiError("validation_error", "Порог должен быть числом от 0 до 100", 400);
  }
  const rule = {
    id: mockNextRuleId++,
    name,
    host_id: body.host_id == null ? null : Number(body.host_id),
    metric: body.metric,
    operator: body.operator,
    threshold: th,
    severity: body.severity,
    is_enabled: true,
  };
  mockRules.push(rule);
  registerRuleMocks(rule);
  return rule;
});
for (const r of mockRules) registerRuleMocks(r);

// ---------- константы ----------
const METRIC_LABELS = { cpu_percent: "CPU", ram_percent: "RAM", disk_percent: "Disk" };
const SEVERITY_LABELS = { low: "Низкая", medium: "Средняя", high: "Высокая" };
const SEVERITY_CLASS = { low: "sev sev-low", medium: "sev sev-warning", high: "sev sev-critical" };

function hostLabel(rule, hosts) {
  if (rule.host_id == null) return "Все хосты";
  const h = hosts.find((x) => x.id === rule.host_id);
  return h ? h.name : `Хост #${rule.host_id}`;
}

function describeError(e, fallback) {
  if (e instanceof ApiError) {
    if (e.code === "NETWORK") return "Нет связи с сервером. Проверьте подключение и повторите.";
    if (e.status >= 500) return "Сервер недоступен. Попробуйте позже.";
    if (e.status === 404) return "Ресурс не найден.";
    if (e.status === 400) return e.message || "Проверьте введённые данные.";
    return e.message || fallback;
  }
  return fallback;
}

// ---------- view ----------
export const view = {
  id: "alert-rules",
  title: "Правила мониторинга",
  group: "monitoring",
  order: 30,

  mount(root) {
    const state = {
      rules: [],
      hosts: [],
      hostsError: null,
      loading: false,
      editing: null,
      saving: false,
    };

    // ===== header =====
    const createBtn = el("button", {
      class: "btn btn--primary",
      onclick: () => openModal(null),
    }, "+ Создать правило");

    const header = el("header", { class: "mon-page__header" },
      el("div", {},
        el("h2", { class: "mon-page__title" }, "Правила мониторинга"),
        el("p", { class: "mon-page__subtitle" }, "Настройте пороги срабатывания уведомлений"),
      ),
      createBtn,
    );

    // ===== summary =====
    const sumTotal = el("div", { class: "summary-card__value" }, "0");
    const sumEnabled = el("div", { class: "summary-card__value" }, "0");
    const sumDisabled = el("div", { class: "summary-card__value" }, "0");

    const summary = el("div", { class: "summary-cards" },
      el("div", { class: "summary-card" },
        el("div", { class: "summary-card__icon" }, "≡"),
        el("div", {},
          el("div", { class: "summary-card__label" }, "Всего правил"),
          sumTotal,
        ),
      ),
      el("div", { class: "summary-card" },
        el("div", { class: "summary-card__icon summary-card__icon--success" }, "✓"),
        el("div", {},
          el("div", { class: "summary-card__label" }, "Активные"),
          sumEnabled,
        ),
      ),
      el("div", { class: "summary-card" },
        el("div", { class: "summary-card__icon summary-card__icon--muted" }, "○"),
        el("div", {},
          el("div", { class: "summary-card__label" }, "Отключённые"),
          sumDisabled,
        ),
      ),
    );

    // ===== error =====
    const errorBox = el("div", { class: "error-box", hidden: true });

    // ===== table =====
    const tbody = el("tbody");
    const table = el("table", { class: "table mon-table" },
      el("thead", {},
        el("tr", {},
          ["Название правила", "Хост", "Метрика", "Условие", "Порог", "Важность", "Действия"]
            .map((h) => el("th", {}, h)),
        ),
      ),
      tbody,
    );
    const card = el("div", { class: "card mon-table-card" }, table);

    // ===== modal =====
    const nameInput = el("input", {
      class: "form__input",
      type: "text",
      maxlength: "200",
      placeholder: "Например, Высокая загрузка CPU",
      required: true,
    });
    const hostSelect = el("select", { class: "form__input" });
    const metricSelect = el("select", { class: "form__input" },
      el("option", { value: "cpu_percent" }, "CPU"),
      el("option", { value: "ram_percent" }, "RAM"),
      el("option", { value: "disk_percent" }, "Disk"),
    );
    const operatorSelect = el("select", { class: "form__input" },
      el("option", { value: ">" }, "больше (>)"),
      el("option", { value: "<" }, "меньше (<)"),
    );
    const thresholdInput = el("input", {
      class: "form__input",
      type: "number",
      min: "0",
      max: "100",
      step: "any",
      placeholder: "0–100",
      required: true,
    });
    const severitySelect = el("select", { class: "form__input" },
      el("option", { value: "low" }, "Низкая"),
      el("option", { value: "medium" }, "Средняя"),
      el("option", { value: "high" }, "Высокая"),
    );

    const thresholdError = el("div", { class: "form__error", hidden: true });
    const formError = el("div", { class: "form__error", hidden: true });

    const submitBtn = el("button", { class: "btn btn--primary", type: "submit" }, "Сохранить");
    const cancelBtn = el("button", {
      class: "btn btn--secondary",
      type: "button",
      onclick: () => closeModal(),
    }, "Отмена");

    const form = el("form", { class: "form", onsubmit: onSubmit },
      el("label", { class: "form__field" },
        el("span", { class: "form__label" }, "Название правила *"),
        nameInput,
      ),
      el("label", { class: "form__field" },
        el("span", { class: "form__label" }, "Хост"),
        hostSelect,
      ),
      el("label", { class: "form__field" },
        el("span", { class: "form__label" }, "Метрика"),
        metricSelect,
      ),
      el("label", { class: "form__field" },
        el("span", { class: "form__label" }, "Условие"),
        operatorSelect,
      ),
      el("label", { class: "form__field" },
        el("span", { class: "form__label" }, "Порог, % *"),
        thresholdInput,
        thresholdError,
      ),
      el("label", { class: "form__field" },
        el("span", { class: "form__label" }, "Важность"),
        severitySelect,
      ),
      formError,
      el("div", { class: "form__actions" }, cancelBtn, submitBtn),
    );

    const modalTitle = el("h3", { class: "modal__title" }, "Создать правило");
    const modal = el("div", { class: "modal", hidden: true },
      el("div", { class: "modal__card" },
        el("button", {
          class: "modal__close",
          type: "button",
          "aria-label": "Закрыть",
          onclick: () => closeModal(),
        }, "×"),
        modalTitle,
        form,
      ),
    );

    // ===== сборка =====
    root.append(
      el("section", { class: "mon-page" },
        header,
        summary,
        errorBox,
        card,
        modal,
      ),
    );

    // ===== рендер =====
    function renderSummary() {
      sumTotal.textContent = String(state.rules.length);
      sumEnabled.textContent = String(state.rules.filter((r) => r.is_enabled).length);
      sumDisabled.textContent = String(state.rules.filter((r) => !r.is_enabled).length);
    }

    function renderTable() {
      createBtn.disabled = state.loading;

      if (state.loading && !state.rules.length) {
        tbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 7, class: "empty" }, "Загрузка...")),
        );
        return;
      }

      if (!state.rules.length) {
        tbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 7, class: "empty" },
            "Правил пока нет. Создайте первое правило.")),
        );
        return;
      }

      tbody.replaceChildren(...state.rules.map((rule) => {
        const toggle = el("input", { type: "checkbox" });
        toggle.checked = !!rule.is_enabled;
        toggle.addEventListener("change", () => toggleRule(rule, toggle.checked, toggle));

        return el("tr", {},
          el("td", {},
            el("label", { class: "toggle", title: rule.is_enabled ? "Включено" : "Отключено" },
              toggle,
              el("span", { class: "toggle__track" }),
            ),
            el("span", { class: "rule-name" }, rule.name),
          ),
          el("td", {}, hostLabel(rule, state.hosts)),
          el("td", {}, METRIC_LABELS[rule.metric] ?? rule.metric),
          el("td", {}, rule.operator),
          el("td", {}, `${rule.threshold}%`),
          el("td", {}, el("span", { class: SEVERITY_CLASS[rule.severity] ?? "sev" },
            SEVERITY_LABELS[rule.severity] ?? rule.severity)),
          el("td", { class: "nowrap" },
            el("button", {
              class: "btn btn--secondary btn--icon",
              title: "Редактировать",
              onclick: () => openModal(rule),
            }, "✎"),
            " ",
            el("button", {
              class: "btn btn--danger btn--icon",
              title: "Удалить",
              onclick: () => deleteRule(rule),
            }, "🗑"),
          ),
        );
      }));
    }

    function renderHostOptions(selectedId = null) {
      hostSelect.replaceChildren();
      hostSelect.append(el("option", { value: "" }, "Все хосты"));
      if (state.hostsError) {
        hostSelect.append(el("option", { value: "", disabled: true }, "Не удалось загрузить хосты"));
        return;
      }
      for (const h of state.hosts) {
        hostSelect.append(el("option", { value: String(h.id) }, h.name));
      }
      hostSelect.value = selectedId == null ? "" : String(selectedId);
    }

    // ===== загрузка =====
    async function loadHosts() {
      try {
        const data = await api.get("/hosts");
        state.hosts = Array.isArray(data?.items) ? data.items : [];
        state.hostsError = null;
      } catch (e) {
        state.hosts = [];
        state.hostsError = describeError(e, "Не удалось загрузить список хостов");
      }
    }

    async function loadRules() {
      if (state.loading) return;
      state.loading = true;
      errorBox.hidden = true;
      renderTable();
      try {
        const data = await api.get("/alert-rules");
        state.rules = Array.isArray(data?.items) ? data.items : [];
      } catch (e) {
        errorBox.replaceChildren(
          describeError(e, "Не удалось загрузить список правил"),
          " ",
          el("button", {
            class: "btn btn--secondary",
            style: "margin-left:12px",
            onclick: () => loadRules(),
          }, "Повторить"),
        );
        errorBox.hidden = false;
      } finally {
        state.loading = false;
        renderSummary();
        renderTable();
      }
    }

    // ===== модалка =====
    function openModal(rule) {
      state.editing = rule;
      nameInput.value = rule ? rule.name : "";
      metricSelect.value = rule ? rule.metric : "cpu_percent";
      operatorSelect.value = rule ? rule.operator : ">";
      thresholdInput.value = rule ? String(rule.threshold) : "";
      severitySelect.value = rule ? rule.severity : "high";
      formError.hidden = true;
      thresholdError.hidden = true;
      renderHostOptions(rule ? rule.host_id : null);
      modalTitle.textContent = rule ? "Редактировать правило" : "Создать правило";
      modal.hidden = false;
      nameInput.focus();
    }

    function closeModal() {
      modal.hidden = true;
      state.editing = null;
      formError.hidden = true;
      thresholdError.hidden = true;
    }

    // ===== сохранение =====
    async function onSubmit(ev) {
      ev.preventDefault();
      formError.hidden = true;
      thresholdError.hidden = true;

      const name = nameInput.value.trim();
      if (!name) {
        formError.textContent = "Укажите название правила";
        formError.hidden = false;
        nameInput.focus();
        return;
      }

      const raw = thresholdInput.value.trim();
      const threshold = raw === "" ? NaN : Number(raw);
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
        thresholdError.textContent = "Введите число от 0 до 100";
        thresholdError.hidden = false;
        thresholdInput.focus();
        return;
      }

      const hostVal = hostSelect.value;
      const hostId = hostVal === "" ? null : Number(hostVal);

      const payload = {
        name,
        host_id: hostId,
        metric: metricSelect.value,
        operator: operatorSelect.value,
        threshold,
        severity: severitySelect.value,
      };
      if (state.editing) payload.is_enabled = !!state.editing.is_enabled;

      state.saving = true;
      submitBtn.disabled = true;
      try {
        if (state.editing) {
          await api.put(`/alert-rules/${state.editing.id}`, payload);
          toast("Правило обновлено", "info");
        } else {
          await api.post("/alert-rules", payload);
          toast("Правило создано", "info");
        }
        closeModal();
        await loadRules();
      } catch (e) {
        formError.textContent = describeError(e, "Не удалось сохранить правило");
        formError.hidden = false;
      } finally {
        state.saving = false;
        submitBtn.disabled = false;
      }
    }

    // ===== удаление =====
    async function deleteRule(rule) {
      if (!confirm(`Удалить правило «${rule.name}»?`)) return;
      errorBox.hidden = true;
      try {
        await api.del(`/alert-rules/${rule.id}`);
        state.rules = state.rules.filter((r) => r.id !== rule.id);
        renderSummary();
        renderTable();
        toast("Правило удалено", "info");
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          toast("Правило уже удалено, список обновлён", "warning");
          await loadRules();
        } else {
          errorBox.textContent = describeError(e, "Не удалось удалить правило");
          errorBox.hidden = false;
        }
      }
    }

    // ===== переключение =====
    async function toggleRule(rule, newEnabled, checkbox) {
      checkbox.disabled = true;
      try {
        const updated = await api.put(`/alert-rules/${rule.id}`, {
          name: rule.name,
          host_id: rule.host_id,
          metric: rule.metric,
          operator: rule.operator,
          threshold: rule.threshold,
          severity: rule.severity,
          is_enabled: newEnabled,
        });
        Object.assign(rule, updated ?? { is_enabled: newEnabled });
        renderSummary();
        renderTable();
        toast(newEnabled ? "Правило включено" : "Правило отключено", "info");
      } catch (e) {
        renderTable(); // откат чекбокса
        toast(describeError(e, "Не удалось изменить статус правила"), "error");
      }
    }

    // ===== старт =====
    renderSummary();
    renderTable();
    (async () => {
      await loadHosts();
      await loadRules();
    })();
  },
};
