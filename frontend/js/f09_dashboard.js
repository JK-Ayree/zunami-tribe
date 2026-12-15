import { api, registerMock } from "./api.js";
import { el, formatTime } from "./ui.js";

const METRIC_SERIES = [
  { key: "cpu_percent", label: "CPU", color: "#2563eb" },
  { key: "ram_percent", label: "RAM", color: "#d97706" },
  { key: "disk_percent", label: "Disk", color: "#16a34a" },
];

const STATUS_LABELS = {
  online: "online",
  offline: "offline",
  unknown: "unknown",
};

// Моки для режима ?mock (GET /hosts регистрирует f02_hosts.js)
registerMock("GET", "/dashboard/summary", () => ({
  total_hosts: 2,
  online_hosts: 1,
  offline_hosts: 1,
}));

registerMock("GET", "/hosts/1/metrics", () => ({
  host_id: 1,
  items: [
    { collected_at: "2026-12-01T10:00:00Z", cpu_percent: 22.4, ram_percent: 58.0, disk_percent: 44.1 },
    { collected_at: "2026-12-01T10:01:00Z", cpu_percent: 31.8, ram_percent: 60.5, disk_percent: 44.2 },
    { collected_at: "2026-12-01T10:02:00Z", cpu_percent: 27.1, ram_percent: 59.2, disk_percent: 44.3 },
    { collected_at: "2026-12-01T10:03:00Z", cpu_percent: 45.6, ram_percent: 63.0, disk_percent: 44.5 },
  ],
}));

function fmtPercent(value) {
  return typeof value === "number" && !Number.isNaN(value) ? `${value.toFixed(1)}%` : "Нет данных";
}

function fmtSeen(iso) {
  return iso ? formatTime(iso) : "Нет данных";
}

function fmtShortTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function drawMetricsChart(canvas, items) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const pad = { left: 46, right: 18, top: 16, bottom: 30 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  ctx.clearRect(0, 0, w, h);
  ctx.font = "12px system-ui, sans-serif";

  // Сетка по Y (0–100%)
  for (const pct of [0, 25, 50, 75, 100]) {
    const y = pad.top + plotH - (pct / 100) * plotH;
    ctx.strokeStyle = "#e2e5ea";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();

    ctx.fillStyle = "#6b7280";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(`${pct}%`, pad.left - 8, y);
  }

  if (!items.length) return;

  const xAt = (idx) =>
    items.length === 1
      ? pad.left + plotW / 2
      : pad.left + (idx / (items.length - 1)) * plotW;

  const yAt = (val) => pad.top + plotH - (Math.max(0, Math.min(100, val)) / 100) * plotH;

  // Подписи времени по оси X (до 6 штук)
  const labelCount = Math.min(items.length, 6);
  ctx.fillStyle = "#6b7280";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (let k = 0; k < labelCount; k++) {
    const idx = labelCount === 1 ? 0 : Math.round((k * (items.length - 1)) / (labelCount - 1));
    ctx.fillText(fmtShortTime(items[idx].collected_at), xAt(idx), pad.top + plotH + 8);
  }

  // Линии для CPU, RAM, Disk
  for (const series of METRIC_SERIES) {
    ctx.strokeStyle = series.color;
    ctx.fillStyle = series.color;
    ctx.lineWidth = 2;
    ctx.beginPath();

    let drawing = false;
    items.forEach((pt, idx) => {
      const val = pt[series.key];
      if (typeof val !== "number" || Number.isNaN(val)) {
        drawing = false;
        return;
      }
      const x = xAt(idx);
      const y = yAt(val);
      if (!drawing) {
        ctx.moveTo(x, y);
        drawing = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();

    if (items.length <= 20) {
      items.forEach((pt, idx) => {
        const val = pt[series.key];
        if (typeof val !== "number" || Number.isNaN(val)) return;
        ctx.beginPath();
        ctx.arc(xAt(idx), yAt(val), 3.5, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
}

export const view = {
  id: "dashboard",
  title: "Дашборд",
  group: "monitoring",
  order: 20,

  mount(root) {
    let destroyed = false;
    const state = {
      summary: { total_hosts: 0, online_hosts: 0, offline_hosts: 0 },
      hosts: [],
      selectedHostId: null,
      history: [],
      loading: false,
    };

    const errorBox = el("div", { class: "error-box", hidden: true });

    // --- Экран 1: Общая сводка ---
    const totalVal = el("div", { class: "stat-value" }, "0");
    const onlineVal = el("div", { class: "stat-value stat-ok" }, "0");
    const offlineVal = el("div", { class: "stat-value stat-crit" }, "0");
    const tbody = el("tbody");

    const summarySection = el(
      "div", {},
      el(
        "div", { class: "toolbar" },
        el("h2", { style: "margin:0" }, "Дашборд мониторинга"),
        el("button", { class: "btn", onclick: () => loadOverview() }, "Обновить"),
      ),
      el(
        "div", { class: "stats-grid" },
        el("div", { class: "card stat-card" }, el("div", { class: "muted" }, "Всего хостов"), totalVal),
        el("div", { class: "card stat-card" }, el("div", { class: "muted" }, "Online"), onlineVal),
        el("div", { class: "card stat-card" }, el("div", { class: "muted" }, "Offline"), offlineVal),
      ),
      el(
        "table", { class: "table" },
        el(
          "thead", {},
          el(
            "tr", {},
            ["Хост", "Статус", "CPU", "RAM", "Disk", "Последнее обновление", ""].map((h) => el("th", {}, h)),
          ),
        ),
        tbody,
      ),
    );

    // --- Экран 2: Детали хоста ---
    const detailTitle = el("h2", { style: "margin:0" });
    const detailStatus = el("span", { class: "sev" });
    const detailSeen = el("div", { class: "muted" });
    const detailCpu = el("div", { class: "stat-value" }, "—");
    const detailRam = el("div", { class: "stat-value" }, "—");
    const detailDisk = el("div", { class: "stat-value" }, "—");
    const chartEmpty = el("div", { class: "empty", hidden: true }, "За последний час метрик пока нет.");
    const canvas = el("canvas", { width: 900, height: 280, class: "metrics-canvas" });

    const legend = el(
      "div", { class: "chart-legend" },
      METRIC_SERIES.map((s) =>
        el(
          "span", { class: "legend-item" },
          el("span", { class: "legend-dot", style: `background:${s.color}` }),
          s.label,
        ),
      ),
    );

    const detailSection = el(
      "div", { hidden: true },
      el(
        "div", { class: "toolbar" },
        el("button", { class: "btn", onclick: () => backToOverview() }, "← Назад к сводке"),
        detailTitle,
        detailStatus,
        el("button", { class: "btn", onclick: () => loadHostDetails(state.selectedHostId) }, "Обновить"),
      ),
      detailSeen,
      el(
        "div", { class: "stats-grid" },
        el("div", { class: "card stat-card" }, el("div", { class: "muted" }, "CPU"), detailCpu),
        el("div", { class: "card stat-card" }, el("div", { class: "muted" }, "RAM"), detailRam),
        el("div", { class: "card stat-card" }, el("div", { class: "muted" }, "Disk"), detailDisk),
      ),
      el(
        "div", { class: "card" },
        el("div", { class: "toolbar", style: "justify-content:space-between" }, el("strong", {}, "История за последний час (до 60 точек)"), legend),
        chartEmpty,
        canvas,
      ),
    );

    root.append(errorBox, summarySection, detailSection);

    function statusClass(status) {
      if (status === "online") return "sev sev-online";
      if (status === "offline") return "sev sev-offline";
      return "sev sev-unknown";
    }

    function renderOverview() {
      totalVal.textContent = String(state.summary.total_hosts ?? 0);
      onlineVal.textContent = String(state.summary.online_hosts ?? 0);
      offlineVal.textContent = String(state.summary.offline_hosts ?? 0);

      if (!state.hosts.length) {
        tbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 7, class: "empty" }, "Зарегистрированных хостов пока нет.")),
        );
        return;
      }

      tbody.replaceChildren(
        ...state.hosts.map((host) => {
          const m = host.last_metrics;
          return el(
            "tr", {},
            el("td", {}, host.name),
            el("td", {}, el("span", { class: statusClass(host.status) }, STATUS_LABELS[host.status] ?? host.status)),
            el("td", {}, m ? fmtPercent(m.cpu_percent) : "Нет данных"),
            el("td", {}, m ? fmtPercent(m.ram_percent) : "Нет данных"),
            el("td", {}, m ? fmtPercent(m.disk_percent) : "Нет данных"),
            el("td", { class: "nowrap" }, fmtSeen(host.last_seen_at)),
            el("td", {}, el("button", { class: "btn btn-sm", onclick: () => openHost(host.id) }, "Открыть")),
          );
        }),
      );
    }

    function renderDetails() {
      const host = state.hosts.find((h) => h.id === state.selectedHostId);
      if (!host) {
        backToOverview();
        return;
      }

      const m = host.last_metrics;
      detailTitle.textContent = host.name;
      detailStatus.className = statusClass(host.status);
      detailStatus.textContent = STATUS_LABELS[host.status] ?? host.status;
      detailSeen.textContent = `Последнее обновление: ${fmtSeen(host.last_seen_at)}`;
      detailSeen.style.marginBottom = "12px";

      detailCpu.textContent = m ? fmtPercent(m.cpu_percent) : "Нет данных";
      detailRam.textContent = m ? fmtPercent(m.ram_percent) : "Нет данных";
      detailDisk.textContent = m ? fmtPercent(m.disk_percent) : "Нет данных";

      const hasHistory = state.history.length > 0;
      chartEmpty.hidden = hasHistory;
      canvas.hidden = !hasHistory;
      if (hasHistory) {
        drawMetricsChart(canvas, state.history);
      }
    }

    async function loadOverview() {
      if (state.loading) return;
      state.loading = true;
      errorBox.hidden = true;
      try {
        const [summary, hostsRes] = await Promise.all([
          api.get("/dashboard/summary"),
          api.get("/hosts"),
        ]);
        if (destroyed) return;
        state.summary = summary ?? { total_hosts: 0, online_hosts: 0, offline_hosts: 0 };
        state.hosts = hostsRes?.items ?? [];
        renderOverview();
      } catch (err) {
        if (destroyed) return;
        errorBox.textContent = `Не удалось загрузить дашборд: ${err.message}`;
        errorBox.hidden = false;
      } finally {
        state.loading = false;
      }
    }

    async function loadHostDetails(hostId) {
      if (state.loading || hostId == null) return;
      state.loading = true;
      errorBox.hidden = true;
      try {
        const [hostsRes, metricsRes] = await Promise.all([
          api.get("/hosts"),
          api.get(`/hosts/${hostId}/metrics`, { minutes: 60 }),
        ]);
        if (destroyed) return;
        state.hosts = hostsRes?.items ?? [];
        state.history = metricsRes?.items ?? [];
        renderDetails();
      } catch (err) {
        if (destroyed) return;
        errorBox.textContent = `Не удалось загрузить метрики хоста: ${err.message}`;
        errorBox.hidden = false;
      } finally {
        state.loading = false;
      }
    }

    function openHost(hostId) {
      state.selectedHostId = hostId;
      summarySection.hidden = true;
      detailSection.hidden = false;
      renderDetails();
      loadHostDetails(hostId);
    }

    function backToOverview() {
      state.selectedHostId = null;
      detailSection.hidden = true;
      summarySection.hidden = false;
      loadOverview();
    }

    loadOverview();

    this._cleanup = () => { destroyed = true; };
  },

  unmount() {
    this._cleanup?.();
  },
};