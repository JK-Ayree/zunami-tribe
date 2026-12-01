// DOM без innerHTML: текст из данных никогда не интерпретируется как HTML.
// el("div", { class: "card", onclick: fn }, "текст", el("b", {}, "жирный"))
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c);
  }
  return node;
}

export function formatTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString("ru-RU");
}

export function toast(message, kind = "info", ms = 4000) {
  let box = document.querySelector(".toasts");
  if (!box) {
    box = el("div", { class: "toasts" });
    document.body.append(box);
  }
  const node = el("div", { class: `toast toast-${kind}` }, message);
  box.append(node);
  setTimeout(() => node.remove(), ms);
}