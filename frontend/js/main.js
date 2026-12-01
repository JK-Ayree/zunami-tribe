import { el, toast } from "./ui.js";
import { initHealth } from "./f01_health.js";

// Новый экран: создать файл, экспортировать view, добавить путь сюда.
const FEATURES = [
  "./f02_hosts.js", "./f03_events.js", "./f08_alert_rules.js", "./f09_dashboard.js", "./f14_alerts.js",
  "./f04_upload.js", "./f05_table.js", "./f07_rules.js", "./f10_aggregate.js", "./f11_profile.js",
  "./f12_validate.js", "./f13_export.js", "./f15_import_sqlite.js", "./f16_search.js",
];

// view = { id, title, group: "monitoring" | "quality", order?, mount(root), unmount?() }
const GROUPS = { monitoring: "Мониторинг", quality: "Качество данных" };

const nav = document.getElementById("nav");
const root = document.getElementById("view");
const views = new Map();
let current = null;

async function loadFeatures() {
  for (const path of FEATURES) {
    try {
      const mod = await import(path);
      if (mod.view) views.set(mod.view.id, mod.view);
    } catch (e) {
      // Сломанный файл одного человека не должен убивать приложение остальных.
      console.error(`Не загрузился ${path}`, e);
      toast(`Не загрузился ${path.slice(2)}: см. консоль`, "error", 8000);
    }
  }
}

function sortedViews(group) {
  return [...views.values()]
    .filter((v) => v.group === group)
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

function renderNav() {
  const groups = Object.entries(GROUPS)
    .map(([key, title]) => {
      const items = sortedViews(key);
      if (!items.length) return null;
      return el(
        "div", { class: "nav-group" },
        el("span", { class: "nav-group-title" }, title),
        items.map((v) => el("a", { href: `#/${v.id}`, "data-id": v.id }, v.title)),
      );
    })
    .filter(Boolean);
  nav.replaceChildren(...groups);
}

async function route() {
  const id = location.hash.replace(/^#\//, "");
  const view = views.get(id) ?? sortedViews("monitoring")[0] ?? sortedViews("quality")[0];

  if (!view) {
    root.replaceChildren(el("p", { class: "empty" }, "Пока ни один экран не подключён."));
    return;
  }

  if (current?.unmount) {
    try { current.unmount(); } catch (e) { console.error(e); }
  }
  current = view;
  nav.querySelectorAll("a").forEach((a) => a.classList.toggle("active", a.dataset.id === view.id));
  root.replaceChildren();

  try {
    await view.mount(root);
  } catch (e) {
    console.error(e);
    root.replaceChildren(el("div", { class: "error-box" }, `Экран «${view.title}» не открылся: ${e.message}`));
  }
}

async function init() {
  initHealth(document.getElementById("health"));
  await loadFeatures();
  renderNav();
  window.addEventListener("hashchange", route);
  route();
}

init();