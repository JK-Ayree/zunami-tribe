import { api } from "./api.js";

export function initHealth(badge) {
  async function tick() {
    try {
      const h = await api.get("/health");
      const failed = Object.entries(h.modules ?? {}).filter(([, s]) => s === "failed").map(([m]) => m);
      badge.className = `health ${h.status === "ok" ? "ok" : "degraded"}`;
      badge.textContent = h.status === "ok" ? "API: ок" : "API: есть проблемы";
      badge.title = failed.length ? `Не загрузились модули: ${failed.join(", ")}` : `v${h.version}, БД: ${h.db}`;
    } catch {
      badge.className = "health down";
      badge.textContent = "API: нет связи";
      badge.title = "";
    }
  }
  tick();
  setInterval(tick, 10000);
}