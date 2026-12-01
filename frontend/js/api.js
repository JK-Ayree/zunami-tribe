// Владелец файла один. Остальные в него не пишут: моки регистрируют из своих файлов.
const BASE = "/api";

export class ApiError extends Error {
  constructor(code, message, status = 0, details = null) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

// Моки: открыть сайт с ?mock — запросы, для которых есть мок, не уходят на сервер.
// В своём файле: registerMock("GET", "/hosts", ({ params, body, form }) => [...]);
const mocks = new Map();
const USE_MOCKS = new URLSearchParams(location.search).has("mock");

export function registerMock(method, path, handler) {
  mocks.set(`${method.toUpperCase()} ${path}`, handler);
}

function buildUrl(path, params) {
  const url = new URL(BASE + path, location.origin);
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
  }
  return url.pathname + url.search;
}

async function toApiError(res) {
  let data = null;
  try { data = await res.json(); } catch { /* тело не JSON */ }
  const err = data?.error;
  return new ApiError(
    err?.code ?? "HTTP_ERROR",
    err?.message ?? `Ошибка ${res.status}`,
    res.status,
    err?.details ?? null,
  );
}

async function request(method, path, { params, body, form } = {}) {
  const mock = USE_MOCKS && mocks.get(`${method} ${path}`);
  if (mock) return mock({ params: params ?? {}, body, form });

  const init = { method, headers: {} };
  if (form) {
    init.body = form;
  } else if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(buildUrl(path, params), init);
  } catch {
    throw new ApiError("NETWORK", "Нет связи с сервером");
  }

  if (res.status === 204) return null;

  if (!res.ok) throw await toApiError(res);

  let data = null;
  try { data = await res.json(); } catch { /* тело не JSON */ }
  return data;
}

function filenameFromDisposition(header, fallback) {
  const match = header?.match(/filename\*?=(?:UTF-8''|"?)([^";\n]+)/i);
  return match ? decodeURIComponent(match[1].replace(/"/g, "")) : fallback;
}

function triggerSave(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

async function download(path, params, fallbackName = "download") {
  const mock = USE_MOCKS && mocks.get(`GET ${path}`);
  if (mock) {
    const content = await mock({ params: params ?? {} });
    const blob = content instanceof Blob ? content : new Blob([String(content ?? "")]);
    triggerSave(blob, fallbackName);
    return;
  }

  let res;
  try {
    res = await fetch(buildUrl(path, params));
  } catch {
    throw new ApiError("NETWORK", "Нет связи с сервером");
  }

  if (!res.ok) throw await toApiError(res);

  const blob = await res.blob();
  const filename = filenameFromDisposition(res.headers.get("Content-Disposition"), fallbackName);
  triggerSave(blob, filename);
}

export const api = {
  get: (path, params) => request("GET", path, { params }),
  post: (path, body) => request("POST", path, { body }),
  put: (path, body) => request("PUT", path, { body }),
  del: (path) => request("DELETE", path),
  upload: (path, formData) => request("POST", path, { form: formData }),
  download: (path, params, fallbackName) => download(path, params, fallbackName),
};