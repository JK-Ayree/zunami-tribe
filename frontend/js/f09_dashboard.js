import { api, registerMock, ApiError } from "./api.js";
import { el, toast } from "./ui.js";

// ---------- моки для ?mock ----------
const mockHosts = [
  { id: 1, name: "lab-server-01", status: "online",  last_seen_at: "2026-11-27T15:00:05Z", last_metrics: { cpu_percent: 23.5, ram_percent: 61.0, disk_percent: 44.2 } },
  { id: 2, name: "db-01",         status: "offline", last_seen_at: "2026-11-27T14:50:00Z", last_metrics: { cpu_percent: 12.0, ram_percent: 55.0, disk_percent: 30.0 } },
  { id: 3, name: "web-01",        status: "unknown", last_seen_at: null,                     last_metrics: null },
];

registerMock("GET", "/dashboard/summary", () => ({
  total_hosts: mockHosts.length,
  online_hosts: mockHosts.filter((h) => h.status === "online").length,
  offline_hosts: mockHosts.filter((h) => h.status === "offline").length,
}));
registerMock("GET", "/hosts", () => ({
  items: mockHosts.map((h) => ({ ...h })),
  total: mockHosts.length,
}));
registerMock("GET", "/hosts/1/metrics", () => ({
  host_id: 1,
  items: Array.from({ length: 15 }, (_, i) => ({
    collected_at: new Date(Date.now() - (15 - i) * 60000).toISOString(),
    cpu_percent: 20 + Math.sin(i) * 10,
    ram_percent: 60 + Math.cos(i) * 5,
    disk_percent: 44 + i * 0.1,
  })),
}));
registerMock("GET", "/hosts/2/metrics", () => ({ host_id: 2, items: [] }));
registerMock("GET", "/hosts/3/metrics", () => ({ host_id: 3, items: [] }));

// ---------- утилиты ----------
function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d) ? "—" : d.toLocaleString("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}
function fmtShortTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d) ? "—" : d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}
function fmtMetric(v) {
  if (v == null || isNaN(Number(v))) return "—";
  return `${Number(v).toFixed(1)}%`;
}
function statusClass(status) {
  const s = String(status || "").toLowerCase();
  if (s === "online") return "host-status host-status--online";
  if (s === "offline") return "host-status host-status--offline";
  return "host-status host-status--unknown";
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

const ICON_SERVER = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="7" rx="1"/><rect x="2" y="14" width="20" height="7" rx="1"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/></svg>`;
const ICON_CHECK  = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
const ICON_CROSS  = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

// ---------- график (SVG, без библиотек) ----------
const SERIES = [
  { key: "cpu_percent",  label: "CPU",  color: "#6355D8" },
  { key: "ram_percent",  label: "RAM",  color: "#D97706" },
  { key: "disk_percent", label: "Disk", color: "#16A344" },
];

function renderChart(container, points) {
  container.replaceChildren();
  if (!points || !points.length) {
    container.append(el("div", { class: "chart-empty" }, "Нет данных за последний час"));
    return;
  }

  const W = 720, H = 280;
  const padL = 42, padR = 16, padT = 12, padB = 28;
  const cw = W - padL - padR;
  const ch = H - padT - padB;
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "chart-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "График метрик за последний час");

  // Y-сетка 0..100
  for (const yVal of [0, 25, 50, 75, 100]) {
    const y = padT + ch - (yVal / 100) * ch;
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", padL);
    line.setAttribute("x2", padL + cw);
    line.setAttribute("y1", y);
    line.setAttribute("y2", y);
    line.setAttribute("stroke", "#E2E6EF");
    line.setAttribute("stroke-width", 1);
    svg.append(line);

    const text = document.createElementNS(svgNS, "text");
    text.setAttribute("x", padL - 6);
    text.setAttribute("y", y + 3);
    text.setAttribute("text-anchor", "end");
    text.setAttribute("font-size", 10);
    text.setAttribute("fill", "#6B7280");
    text.textContent = `${yVal}%`;
    svg.append(text);
  }

  const n = points.length;
  const xFor = (i) => (n === 1 ? padL + cw / 2 : padL + (i / (n - 1)) * cw);
  const yFor = (v) => padT + ch - (Math.max(0, Math.min(100, Number(v) || 0)) / 100) * ch;

  for (const s of SERIES) {
    const coords = points.map((p, i) => ({ x: xFor(i), y: yFor(p[s.key]) }));

    if (n > 1) {
      const d = coords.map((c, i) => (i === 0 ? "M" : "L") + c.x.toFixed(1) + " " + c.y.toFixed(1)).join(" ");
      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", s.color);
      path.setAttribute("stroke-width", 2);
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("stroke-linecap", "round");
      svg.append(path);
    }

    if (n <= 30) {
      for (const c of coords) {
        const circle = document.createElementNS(svgNS, "circle");
        circle.setAttribute("cx", c.x);
        circle.setAttribute("cy", c.y);
        circle.setAttribute("r", 2.5);
        circle.setAttribute("fill", s.color);
        svg.append(circle);
      }
    }
  }

  const firstLabel = document.createElementNS(svgNS, "text");
  firstLabel.setAttribute("x", padL);
  firstLabel.setAttribute("y", H - 8);
  firstLabel.setAttribute("font-size", 10);
  firstLabel.setAttribute("fill", "#6B7280");
  firstLabel.textContent = fmtShortTime(points[0].collected_at);
  svg.append(firstLabel);

  if (n > 1) {
    const lastLabel = document.createElementNS(svgNS, "text");
    lastLabel.setAttribute("x", padL + cw);
    lastLabel.setAttribute("y", H - 8);
    lastLabel.setAttribute("text-anchor", "end");
    lastLabel.setAttribute("font-size", 10);
    lastLabel.setAttribute("fill", "#6B7280");
    lastLabel.textContent = fmtShortTime(points[n - 1].collected_at);
    svg.append(lastLabel);
  }

  container.append(svg);
}

function chartLegend() {
  return el("div", { class: "chart-legend" },
    ...SERIES.map((s) =>
      el("span", { class: "chart-legend__item" },
        el("span", { class: "chart-legend__swatch", style: `background:${s.color}` }),
        s.label,
      ),
    ),
  );
}

// ---------- view ----------
export const view = {
  id: "dashboard",
  title: "Дашборд",
  group: "monitoring",
  order: 10,

  mount(root) {
    const state = {
      mode: "summary",
      summary: null,
      hosts: [],
      loading: false,
      error: null,
      selectedHost: null,
      metrics: null,
      metricsLoading: false,
      metricsError: null,
    };

    // ===== SUMMARY =====
    const summarySection = el("div", { class: "mon-page" });

    const refreshSummaryBtn = el("button", {
      class: "btn btn--secondary",
      onclick: () => loadSummary(),
    }, "Обновить");

    const summaryHeader = el("header", { class: "mon-page__header" },
      el("div", {},
        el("h2", { class: "mon-page__title" }, "Дашборд"),
        el("p", { class: "mon-page__subtitle" }, "Сводка по хостам и текущие показатели"),
      ),
      refreshSummaryBtn,
    );

    const summaryError = el("div", { class: "error-box", hidden: true });

    const totalValue = el("div", { class: "summary-card__value" }, "—");
    const onlineValue = el("div", { class: "summary-card__value" }, "—");
    const offlineValue = el("div", { class: "summary-card__value" }, "—");

    const iconTotal = el("div", { class: "summary-card__icon" });
    iconTotal.innerHTML = ICON_SERVER;
    const iconOnline = el("div", { class: "summary-card__icon summary-card__icon--success" });
    iconOnline.innerHTML = ICON_CHECK;
    const iconOffline = el("div", { class: "summary-card__icon summary-card__icon--danger" });
    iconOffline.innerHTML = ICON_CROSS;

    const summaryCards = el("div", { class: "summary-cards" },
      el("div", { class: "summary-card" }, iconTotal,
        el("div", {}, el("div", { class: "summary-card__label" }, "Всего хостов"), totalValue)),
      el("div", { class: "summary-card" }, iconOnline,
        el("div", {}, el("div", { class: "summary-card__label" }, "Онлайн"), onlineValue)),
      el("div", { class: "summary-card" }, iconOffline,
        el("div", {}, el("div", { class: "summary-card__label" }, "Офлайн"), offlineValue)),
    );

    const hostsTbody = el("tbody");
    const hostsTable = el("table", { class: "table mon-table" },
      el("thead", {},
        el("tr", {},
          ["Название", "Статус", "CPU", "RAM", "Disk", "Последнее обновление", "Действия"]
            .map((h) => el("th", {}, h)),
        ),
      ),
      hostsTbody,
    );
    const hostsCard = el("div", { class: "card mon-table-card" }, hostsTable);

    summarySection.append(summaryHeader, summaryError, summaryCards, hostsCard);

    // ===== DETAIL =====
    const detailSection = el("div", { class: "mon-page", hidden: true });

    const backBtn = el("button", {
      class: "btn btn--secondary dashboard-detail__back",
      onclick: () => backToSummary(),
    }, "← Назад к сводке");

    const detailName = el("h2", { class: "dashboard-detail__name" }, "—");
    const detailStatus = el("span", { class: "host-status" }, "—");
    const detailSeen = el("div", { class: "dashboard-detail__seen" }, "—");
    const detailRefreshBtn = el("button", {
      class: "btn btn--secondary",
      onclick: () => loadMetrics(state.selectedHost?.id),
    }, "Обновить");

    const detailHeader = el("div", { class: "dashboard-detail__header" },
      el("div", { class: "dashboard-detail__host" },
        el("div", {},
          el("div", { style: "display:flex;align-items:center;gap:10px" }, detailName, detailStatus),
          detailSeen,
        ),
      ),
      detailRefreshBtn,
    );

    const metricsError = el("div", { class: "error-box", hidden: true });

    const curCpu = el("div", { class: "summary-card__value" }, "—");
    const curRam = el("div", { class: "summary-card__value" }, "—");
    const curDisk = el("div", { class: "summary-card__value" }, "—");

    const detailCards = el("div", { class: "summary-cards" },
      el("div", { class: "summary-card" },
        el("div", {},
          el("div", { class: "summary-card__label" },
            el("span", { class: "summary-card__dot", style: "background:#6355D8" }), "CPU"),
          curCpu,
        ),
      ),
      el("div", { class: "summary-card" },
        el("div", {},
          el("div", { class: "summary-card__label" },
            el("span", { class: "summary-card__dot", style: "background:#D97706" }), "RAM"),
          curRam,
        ),
      ),
      el("div", { class: "summary-card" },
        el("div", {},
          el("div", { class: "summary-card__label" },
            el("span", { class: "summary-card__dot", style: "background:#16A344" }), "Disk"),
          curDisk,
        ),
      ),
    );

    const chartWrap = el("div", { class: "chart-wrap" });
    const chartCard = el("div", { class: "card chart-card" },
      el("h3", { class: "chart-card__title" }, "Метрики за последний час"),
      chartLegend(),
      chartWrap,
    );

    detailSection.append(backBtn, detailHeader, metricsError, detailCards, chartCard);

    root.append(el("section", {}, summarySection, detailSection));

    // ===== рендер =====
    function setMode(mode) {
      state.mode = mode;
      summarySection.hidden = mode !== "summary";
      detailSection.hidden = mode !== "detail";
    }

    function renderSummary() {
      refreshSummaryBtn.disabled = state.loading;
      const s = state.summary;
      totalValue.textContent = s ? String(s.total_hosts ?? 0) : "—";
      onlineValue.textContent = s ? String(s.online_hosts ?? 0) : "—";
      offlineValue.textContent = s ? String(s.offline_hosts ?? 0) : "—";

      if (state.loading && !state.hosts.length) {
        hostsTbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 7, class: "empty" }, "Загрузка...")),
        );
        return;
      }

      if (!state.hosts.length) {
        hostsTbody.replaceChildren(
          el("tr", {}, el("td", { colspan: 7, class: "empty" },
            "Хостов пока нет. Зарегистрируйте хост в разделе Хосты.")),
        );
        return;
      }

      hostsTbody.replaceChildren(...state.hosts.map((h) => {
        const m = h.last_metrics;
        return el("tr", {},
          el("td", {}, h.name),
          el("td", {}, el("span", { class: statusClass(h.status) }, h.status || "unknown")),
          el("td", {}, fmtMetric(m?.cpu_percent)),
          el("td", {}, fmtMetric(m?.ram_percent)),
          el("td", {}, fmtMetric(m?.disk_percent)),
          el("td", { class: "muted" }, fmtDateTime(h.last_seen_at)),
          el("td", {},
            el("button", {
              class: "btn btn--secondary btn--icon",
              onclick: () => openHost(h),
            }, "Открыть"),
          ),
        );
      }));
    }

    function currentMetrics() {
      const items = state.metrics?.items ?? [];
      if (items.length) {
        const last = items[items.length - 1];
        return { cpu: last.cpu_percent, ram: last.ram_percent, disk: last.disk_percent };
      }
      const lm = state.selectedHost?.last_metrics;
      if (lm) return { cpu: lm.cpu_percent, ram: lm.ram_percent, disk: lm.disk_percent };
      return { cpu: null, ram: null, disk: null };
    }

    function renderDetail() {
      const h = state.selectedHost;
      if (!h) return;

      detailName.textContent = h.name;
      detailStatus.textContent = h.status || "unknown";
      detailStatus.className = statusClass(h.status);
      detailSeen.textContent = h.last_seen_at
        ? `Последнее обновление: ${fmtDateTime(h.last_seen_at)}`
        : "Последнее обновление: —";

      const cur = currentMetrics();
      curCpu.textContent = fmtMetric(cur.cpu);
      curRam.textContent = fmtMetric(cur.ram);
      curDisk.textContent = fmtMetric(cur.disk);

      if (state.metricsError) {
        chartWrap.replaceChildren(el("div", { class: "chart-empty" }, state.metricsError));
      } else if (state.metricsLoading) {
        chartWrap.replaceChildren(el("div", { class: "chart-empty" }, "Загрузка..."));
      } else {
        renderChart(chartWrap, state.metrics?.items ?? []);
      }
    }

    // ===== запросы =====
    async function loadSummary() {
      if (state.loading) return;
      state.loading = true;
      state.error = null;
      summaryError.hidden = true;
      renderSummary();
      try {
        const [sum, hosts] = await Promise.all([
          api.get("/dashboard/summary"),
          api.get("/hosts"),
        ]);
        state.summary = sum;
        state.hosts = Array.isArray(hosts?.items) ? hosts.items : [];
      } catch (e) {
        state.error = describeError(e, "Не удалось загрузить сводку");
        summaryError.replaceChildren(
          state.error, " ",
          el("button", {
            class: "btn btn--secondary",
            style: "margin-left:12px",
            onclick: () => loadSummary(),
          }, "Повторить"),
        );
        summaryError.hidden = false;
      } finally {
        state.loading = false;
        renderSummary();
      }
    }

    async function loadMetrics(hostId) {
      if (hostId == null) return;
      state.metricsLoading = true;
      state.metricsError = null;
      metricsError.hidden = true;
      detailRefreshBtn.disabled = true;
      renderDetail();
      try {
        const data = await api.get(`/hosts/${hostId}/metrics`, { minutes: 60 });
        if (state.selectedHost?.id !== hostId) return;
        state.metrics = data;
      } catch (e) {
        if (state.selectedHost?.id !== hostId) return;
        state.metrics = null;
        state.metricsError = describeError(e, "Не удалось загрузить метрики");
        metricsError.replaceChildren(
          state.metricsError, " ",
          el("button", {
            class: "btn btn--secondary",
            onclick: () => loadMetrics(hostId),
          }, "Повторить"),
        );
        metricsError.hidden = false;
      } finally {
        if (state.selectedHost?.id === hostId) {
          state.metricsLoading = false;
          detailRefreshBtn.disabled = false;
          renderDetail();
        }
      }
    }

    // ===== навигация =====
    function openHost(host) {
      state.selectedHost = host;
      state.metrics = null;
      state.metricsError = null;
      state.metricsLoading = true;
      setMode("detail");
      renderDetail();
      loadMetrics(host.id);
    }

    function backToSummary() {
      state.selectedHost = null;
      state.metrics = null;
      state.metricsError = null;
      setMode("summary");
      loadSummary();
    }

    // ===== старт =====
    renderSummary();
    loadSummary();
  },
};
