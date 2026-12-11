import { api, ApiError, registerMock } from './api.js';
import { el } from './ui.js';

const LIMIT = 20 * 1024 * 1024;
const demo = new URLSearchParams(location.search).has('mock');
const fmt = new Intl.NumberFormat('ru-RU');
const typeOf = file => file?.name.match(/\.(csv|json)$/i)?.[1].toLowerCase();

// Explicit demo only; no local parsing or persistence.
registerMock('POST', '/datasets', async ({ form }) => {
  const file = form.get('file'), name = String(form.get('name') ?? '').trim();
  await new Promise(resolve => setTimeout(resolve, 650));
  if (!name || !typeOf(file) || !file.size) throw new ApiError('validation_error', 'Invalid file', 400);
  if (file.size > LIMIT) throw new ApiError('file_too_large', 'File too large', 413);
  return { id: 1, name, original_filename: file.name, source_type: typeOf(file), row_count: 1500,
    columns: ['product', 'price', 'quantity'], has_cleaned: false, created_at: new Date().toISOString() };
});

function message(e) {
  if (e?.code === 'file_too_large') return 'Размер файла превышает 20 МБ.';
  if (e?.code === 'row_limit_exceeded') return 'В файле больше 100 000 строк.';
  if (e?.code === 'validation_error') return 'Некорректный файл или название датасета. Проверьте данные.';
  if (e?.code === 'NETWORK') return 'Нет связи с сервером. Повторите попытку.';
  if ([404, 405].includes(e?.status)) return 'API загрузки недоступен. Проверьте подключение серверной части F4.';
  return 'Не удалось загрузить датасет. Повторите попытку позже.';
}

export const view = {
  id: 'upload', title: 'Загрузка датасета', group: 'quality', order: 40,
  mount(root) {
    let file = null, busy = false;
    const name = el('input', { id: 'f04-name', type: 'text', placeholder: 'Например, Продажи за 2024 год', required: true });
    const picker = el('input', { id: 'f04-file', type: 'file', accept: '.csv,.json', class: 'f04-file-input', tabindex: '-1' });
    const choose = el('button', { type: 'button', class: 'f04-choose', onclick: () => picker.click() }, 'Выбрать файл');
    const drop = el('div', { class: 'f04-drop' }, el('span', { class: 'f04-icon', 'aria-hidden': 'true' }, '↑'), choose, el('span', { class: 'f04-muted' }, 'или перетащите его сюда'));
    const filename = el('strong', { class: 'f04-filename' });
    const size = el('span', { class: 'f04-muted' });
    const remove = el('button', { type: 'button', class: 'f04-secondary', onclick: () => select(null) }, 'Убрать файл');
    const selected = el('div', { class: 'f04-selected', hidden: true }, el('div', {}, filename, size), remove);
    const error = el('div', { class: 'f04-error f04-alert', role: 'alert', hidden: true });
    const progress = el('div', { class: 'f04-progress', role: 'status', hidden: true }, el('span', { class: 'f04-spinner', 'aria-hidden': 'true' }), 'Идёт загрузка и обработка файла…');
    const submit = el('button', { type: 'submit', class: 'f04-primary', disabled: true }, 'Загрузить датасет');
    const form = el('form', { class: 'f04-card f04-form', onsubmit: upload, novalidate: true }, el('label', { for: 'f04-name' }, 'Название датасета'), name, el('label', { for: 'f04-file' }, 'Файл датасета'), picker, drop, selected, el('span', { class: 'f04-muted' }, 'CSV, JSON · До 20 МБ · До 100 000 строк'), error, progress, submit);
    const result = el('section', { class: 'f04-result', 'aria-live': 'polite', hidden: true });
    const aside = el('aside', { class: 'f04-card f04-requirements' }, el('h3', {}, 'Требования к файлу'), el('dl', {}, el('dt', {}, 'Формат'), el('dd', {}, 'CSV или JSON'), el('dt', {}, 'Максимальный размер'), el('dd', {}, '20 МБ'), el('dt', {}, 'Количество строк'), el('dd', {}, 'До 100 000')), el('p', { class: 'f04-muted' }, 'Содержимое файла проверяется на сервере.'));
    const screen = el('section', { class: 'f04-screen' }, el('h2', {}, 'Загрузка датасета'), el('p', { class: 'f04-description' }, 'Загрузите CSV или JSON для дальнейшей работы с данными.'), demo ? el('div', { class: 'f04-alert f04-demo', role: 'status' }, 'Демонстрационный режим: метаданные условные, файл не отправляется и не сохраняется.') : null, el('div', { class: 'f04-layout' }, el('div', {}, form, result), aside));
    root.append(screen);
    function fail(text = '') { error.textContent = text; error.hidden = !text; }
    function refresh() {
      name.disabled = picker.disabled = choose.disabled = remove.disabled = busy;
      submit.disabled = busy || !file || !name.value.trim();
      submit.textContent = busy ? 'Загрузка…' : 'Загрузить датасет';
      form.setAttribute('aria-busy', String(busy)); progress.hidden = !busy;
      selected.hidden = !file; filename.textContent = file?.name ?? '';
      size.textContent = file ? `${fmt.format(Math.round(file.size / 1024 * 10) / 10)} КБ` : '';
    }
    function select(next) {
      if (busy) return;
      picker.value = ''; file = null; fail();
      if (next) {
        if (!typeOf(next)) fail('Выберите файл CSV или JSON.');
        else if (next.size > LIMIT) fail('Размер файла превышает 20 МБ.');
        else if (!next.size) fail('Файл пуст. Выберите другой файл.');
        else file = next;
      }
      refresh();
    }
    name.addEventListener('input', refresh);
    picker.addEventListener('change', () => select(picker.files[0] ?? null));
    drop.addEventListener('dragover', e => { e.preventDefault(); if (!busy) drop.classList.add('f04-dragging'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('f04-dragging'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('f04-dragging'); if (!busy) { if (e.dataTransfer.files.length !== 1) fail('Выберите один файл.'); else select(e.dataTransfer.files[0]); } });
    function success(data) {
      const metric = (label, value) => el('div', { class: 'f04-metric' }, el('span', {}, label), el('strong', {}, value));
      result.replaceChildren(el('div', { class: 'f04-alert f04-success', role: 'status' }, demo ? 'Демонстрационная загрузка завершена' : 'Датасет успешно загружен!'), el('div', { class: 'f04-card' }, el('h3', { class: 'f04-filename' }, data.name), el('p', { class: 'f04-muted f04-filename' }, data.original_filename), el('div', { class: 'f04-metrics' }, metric('Формат', data.source_type.toUpperCase()), metric('Строки', fmt.format(data.row_count)), metric('Столбцы', fmt.format(data.columns.length))), el('button', { type: 'button', class: 'f04-secondary', onclick: () => { result.hidden = true; result.replaceChildren(); form.hidden = false; name.value = ''; select(null); name.focus(); } }, 'Загрузить ещё один файл')));
      form.hidden = true; result.hidden = false;
    }
    async function upload(e) {
      e.preventDefault(); if (busy) return;
      if (!file || !name.value.trim()) { fail('Укажите название и выберите файл.'); return; }
      const body = new FormData(); body.append('name', name.value.trim()); body.append('file', file);
      busy = true; fail(); refresh();
      try {
        const data = await api.upload('/datasets', body);
        if (!screen.isConnected) return;
        if (!data || !Number.isInteger(data.id) || typeof data.name !== 'string' || typeof data.original_filename !== 'string' || !['csv','json'].includes(data.source_type) || !Number.isInteger(data.row_count) || data.row_count < 0 || !Array.isArray(data.columns)) { fail('Неожиданный ответ сервера. Проверьте список датасетов перед повторной загрузкой.'); return; }
        success(data);
      } catch (e) { if (screen.isConnected) fail(message(e)); }
      finally { busy = false; if (screen.isConnected) refresh(); }
    }
    refresh();
  },
};
