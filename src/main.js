import '@fontsource/fraunces/latin-500.css';
import '@fontsource/fraunces/latin-600.css';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-500.css';
import '@fontsource/dm-sans/latin-700.css';
import '@fontsource/dm-mono/latin-400.css';
import '@fontsource/dm-mono/latin-500.css';
import './style.css';

import { addressLines, addressText, filterResults, isCityWideCep, mapUrl } from './lib/address.js';
import { CepError, createCepClient, lookupMany } from './lib/api.js';
import { UFS, cepProblem, extractCeps, formatCep, maskCep, normalizeCep, validateAddressQuery } from './lib/cep.js';
import { batchToCSV } from './lib/csv.js';
import { loadHistory, pushHistory, removeFromHistory, saveHistory } from './lib/history.js';

const BATCH_LIMIT = 50;
const $ = (sel) => document.querySelector(sel);
const client = createCepClient();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------------------------------------------------------------- aviso flutuante

let toastTimer = 0;
function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), 2400);
}

async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Fallback para navegadores sem a Clipboard API ou sem permissão.
    const area = el('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand?.('copy');
    area.remove();
    if (!ok) {
      toast('Não foi possível copiar. Selecione o texto e use Ctrl+C.');
      return;
    }
  }
  toast(message);
}

// ---------------------------------------------------------------- abas

const tabs = [...document.querySelectorAll('[role="tab"]')];

function selectTab(tab, { focus = false } = {}) {
  for (const t of tabs) {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    $(`#${t.getAttribute('aria-controls')}`).hidden = !selected;
  }
  if (focus) tab.focus();
}

for (const tab of tabs) {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    const i = tabs.indexOf(tab);
    const moves = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 };
    if (event.key in moves) {
      event.preventDefault();
      selectTab(tabs[(moves[event.key] + tabs.length) % tabs.length], { focus: true });
    }
  });
}

// ---------------------------------------------------------------- consulta por CEP

const cepInput = $('#cep-input');
let history = loadHistory();
let current = null;
let lookupController = null;
let lastQueried = '';

function setCepStatus(kind) {
  $('#cep-status').dataset.kind = kind;
  $('#cep-empty').hidden = kind !== 'idle';
  $('#cep-loading').hidden = kind !== 'loading';
  $('#cep-notice').hidden = !['not-found', 'error'].includes(kind);
  $('#cep-status').hidden = kind === 'found';
  $('#result').hidden = kind !== 'found';
}

function showCepNotice(kind, title, text, retry = false) {
  setCepStatus(kind);
  $('#cep-notice').dataset.kind = kind;
  $('#cep-notice-title').textContent = title;
  $('#cep-notice-text').textContent = text;
  $('#cep-retry').hidden = !retry;
}

async function lookup(input, { fromHistory = false } = {}) {
  const problem = cepProblem(input);
  if (problem) {
    $('#cep-error').textContent = problem;
    cepInput.setAttribute('aria-invalid', 'true');
    return;
  }
  const cep = normalizeCep(input);
  $('#cep-error').textContent = '';
  cepInput.removeAttribute('aria-invalid');
  cepInput.value = formatCep(cep);
  lastQueried = cep;

  // Abrir do histórico não precisa de rede.
  const saved = fromHistory && history.find((h) => h.cep === cep);
  if (saved) {
    showResult(saved);
    return;
  }

  lookupController?.abort();
  lookupController = new AbortController();
  $('#cep-loading-value').textContent = formatCep(cep);
  setCepStatus('loading');
  $('#lookup-submit').disabled = true;
  try {
    const address = await client.lookup(cep, { signal: lookupController.signal });
    history = pushHistory(history, address);
    saveHistory(history);
    renderHistory();
    showResult(address);
  } catch (error) {
    if (error.kind === 'aborted') return;
    if (error.kind === 'not-found') {
      const partial = error.failures.length ? ' Um dos serviços não respondeu, então vale tentar de novo mais tarde.' : '';
      showCepNotice('not-found', 'CEP não encontrado', `${error.message} Confira os números ou busque pelo endereço na aba "Por endereço".${partial}`);
    } else {
      const detail = error instanceof CepError ? error.message : 'Erro inesperado na consulta.';
      showCepNotice('error', 'Não foi possível consultar agora', detail, true);
    }
  } finally {
    $('#lookup-submit').disabled = false;
  }
}

function setFact(id, value) {
  const dd = $(id);
  dd.textContent = value || '—';
  dd.classList.toggle('is-empty', !value);
}

function showResult(address) {
  current = address;
  setCepStatus('found');
  $('#result-cep').textContent = formatCep(address.cep);
  $('#result-address').replaceChildren(
    ...addressLines(address).slice(0, -1).flatMap((line, i) => (i ? [el('br'), line] : [line])),
  );
  const note = $('#result-note');
  note.hidden = !isCityWideCep(address);
  note.textContent = 'CEP único da cidade: vale para todos os endereços do município, sem logradouro específico.';
  setFact('#f-neighborhood', address.neighborhood);
  setFact('#f-city', address.city);
  setFact('#f-state', `${address.stateName} (${address.state})`);
  setFact('#f-region', address.region);
  setFact('#f-ibge', address.ibge);
  setFact('#f-ddd', address.ddd ? `(${address.ddd})` : '');
  $('#pm-uf').textContent = address.state;
  $('#pm-src').textContent = address.source;
  $('#map-link').href = mapUrl(address);
  $('#result-source').textContent =
    `Fonte: ${address.source}` + (address.fallback ? ' (o ViaCEP não respondeu ou não tinha este CEP, então a BrasilAPI foi usada)' : '');
  const url = new URL(window.location.href);
  url.searchParams.set('cep', address.cep);
  window.history.replaceState(null, '', url);
  renderHistory();
}

cepInput.addEventListener('input', (event) => {
  const { value, caret } = maskCep(cepInput.value, cepInput.selectionStart ?? cepInput.value.length);
  // Colar "CEP: 01001-000" ou um texto com o CEP funciona: só os dígitos importam.
  cepInput.value = value;
  if (event.inputType !== 'insertFromPaste') cepInput.setSelectionRange?.(caret, caret);
  $('#cep-error').textContent = '';
  cepInput.removeAttribute('aria-invalid');
  const digits = normalizeCep(value);
  if (digits && digits !== lastQueried) lookup(digits);
});

$('#lookup-form').addEventListener('submit', (event) => {
  event.preventDefault();
  lookup(cepInput.value);
});

$('#cep-retry').addEventListener('click', () => lookup(lastQueried));

for (const button of document.querySelectorAll('[data-example]')) {
  button.addEventListener('click', () => lookup(button.dataset.example));
}

$('#copy-address').addEventListener('click', () => current && copy(addressText(current), 'Endereço copiado'));
$('#copy-cep').addEventListener('click', () => current && copy(formatCep(current.cep), 'CEP copiado'));

// ---------------------------------------------------------------- histórico

function renderHistory() {
  const list = $('#history-list');
  $('#history-empty').hidden = history.length > 0;
  $('#history-clear').hidden = history.length === 0;
  list.replaceChildren(
    ...history.map((entry) => {
      const li = el('li', 'history__item');
      const open = el('button', 'history__open');
      open.type = 'button';
      if (current?.cep === entry.cep) open.setAttribute('aria-current', 'true');
      open.append(el('span', 'history__cep', formatCep(entry.cep)), el('span', 'history__where', [entry.street, `${entry.city}/${entry.state}`].filter(Boolean).join(' · ')));
      open.addEventListener('click', () => lookup(entry.cep, { fromHistory: true }));
      const remove = el('button', 'history__remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remover ${formatCep(entry.cep)} do histórico`);
      remove.addEventListener('click', () => {
        history = removeFromHistory(history, entry.cep);
        saveHistory(history);
        renderHistory();
      });
      li.append(open, remove);
      return li;
    }),
  );
}

$('#history-clear').addEventListener('click', () => {
  history = [];
  saveHistory(history);
  renderHistory();
});

// ---------------------------------------------------------------- busca por endereço

const ufSelect = $('#uf');
ufSelect.append(...UFS.map(([code, name]) => Object.assign(el('option', '', `${code} — ${name}`), { value: code })));
let addressResults = [];

function showAddressNotice(title, text) {
  $('#address-notice').hidden = false;
  $('#address-notice-title').textContent = title;
  $('#address-notice-text').textContent = text;
}

function renderAddressRows() {
  const term = $('#address-filter').value;
  const rows = filterResults(addressResults, term);
  $('#address-count').textContent =
    `${addressResults.length} ${addressResults.length === 1 ? 'CEP encontrado' : 'CEPs encontrados'}` +
    (term.trim() ? ` · ${rows.length} no filtro` : '') +
    (addressResults.length >= 50 ? ' (limite do ViaCEP: refine a busca)' : '');
  $('#address-rows').replaceChildren(
    ...rows.map((r) => {
      const tr = el('tr');
      const open = el('button', 'link link--mono', formatCep(r.cep));
      open.type = 'button';
      open.title = 'Abrir este CEP';
      open.addEventListener('click', () => {
        selectTab($('#tab-cep'));
        history = pushHistory(history, r);
        saveHistory(history);
        showResult(r);
        cepInput.value = formatCep(r.cep);
        lastQueried = r.cep;
      });
      const copyBtn = el('button', 'btn btn--small', 'Copiar');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', () => copy(formatCep(r.cep), `CEP ${formatCep(r.cep)} copiado`));
      const cells = [open, r.street, r.complement || '—', r.neighborhood || '—', copyBtn].map((content, i) => {
        const td = el('td');
        td.dataset.label = ['CEP', 'Logradouro', 'Complemento', 'Bairro', ''][i];
        td.append(content);
        return td;
      });
      tr.append(...cells);
      return tr;
    }),
  );
}

$('#address-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const check = validateAddressQuery({ uf: ufSelect.value, city: $('#city').value, street: $('#street').value });
  for (const field of ['uf', 'city', 'street']) {
    $(`#${field}-error`).textContent = check.errors[field] ?? '';
    $(`#${field}`).toggleAttribute('aria-invalid', Boolean(check.errors[field]));
  }
  if (!check.valid) return;

  $('#address-notice').hidden = true;
  $('#address-submit').disabled = true;
  $('#address-submit').textContent = 'Buscando…';
  try {
    addressResults = await client.searchAddress(check.value);
    $('#address-filter').value = '';
    $('#address-results').hidden = addressResults.length === 0;
    if (addressResults.length === 0) {
      showAddressNotice('Nenhum CEP encontrado', 'Confira a grafia da cidade e do logradouro. Tente só uma parte do nome, sem "Rua" ou "Avenida".');
    } else {
      renderAddressRows();
    }
  } catch (error) {
    $('#address-results').hidden = true;
    showAddressNotice('Não foi possível buscar agora', error instanceof CepError ? error.message : 'Erro inesperado.');
  } finally {
    $('#address-submit').disabled = false;
    $('#address-submit').textContent = 'Buscar CEPs';
  }
});

$('#address-filter').addEventListener('input', renderAddressRows);

// ---------------------------------------------------------------- lote

const batchText = $('#batch-text');
let batchCeps = [];
let batchResults = [];
let batchController = null;

function updateDetected() {
  const all = extractCeps(batchText.value);
  batchCeps = all.slice(0, BATCH_LIMIT);
  const extra = all.length - batchCeps.length;
  $('#batch-detected').textContent = all.length
    ? `${all.length} ${all.length === 1 ? 'CEP encontrado' : 'CEPs encontrados'}${extra > 0 ? ` — serão consultados os primeiros ${BATCH_LIMIT}` : ''}.`
    : 'Nenhum CEP encontrado no texto.';
  $('#batch-start').disabled = batchCeps.length === 0 || Boolean(batchController);
  $('#batch-start').textContent = batchCeps.length ? `Consultar ${batchCeps.length}` : 'Consultar';
}

const STATUS_LABEL = { 'not-found': 'Não encontrado', invalid: 'Inválido', unavailable: 'Indisponível' };

function batchRow(result, cep) {
  const tr = el('tr');
  const status = !result ? ['Na fila', 'queued'] : result.ok ? ['Encontrado', 'ok'] : [STATUS_LABEL[result.kind] ?? 'Erro', 'fail'];
  const badge = el('span', `badge badge--${status[1]}`, status[0]);
  const a = result?.ok ? result.address : null;
  const values = [formatCep(cep), badge, a ? [a.street, a.neighborhood].filter(Boolean).join(', ') || '(CEP geral da cidade)' : '', a ? `${a.city}/${a.state}` : ''];
  tr.append(
    ...values.map((v, i) => {
      const td = el('td', i === 0 ? 'mono' : '');
      td.dataset.label = ['CEP', 'Situação', 'Endereço', 'Cidade/UF'][i];
      td.append(v);
      return td;
    }),
  );
  return tr;
}

function renderBatch() {
  const done = batchResults.filter(Boolean);
  const found = done.filter((r) => r.ok).length;
  $('#batch-rows').replaceChildren(...batchCeps.map((cep, i) => batchRow(batchResults[i], cep)));
  $('#batch-bar').style.width = `${(done.length / batchCeps.length) * 100}%`;
  $('#batch-progress').setAttribute('aria-valuemax', String(batchCeps.length));
  $('#batch-progress').setAttribute('aria-valuenow', String(done.length));
  $('#batch-summary').textContent = `${done.length} de ${batchCeps.length} consultados · ${found} ${found === 1 ? 'encontrado' : 'encontrados'} · ${done.length - found} com problema`;
  $('#batch-export').disabled = done.length === 0 || Boolean(batchController);
}

batchText.addEventListener('input', updateDetected);

$('#batch-start').addEventListener('click', async () => {
  if (!batchCeps.length) return;
  batchResults = new Array(batchCeps.length);
  batchController = new AbortController();
  $('#batch-results').hidden = false;
  $('#batch-cancel').hidden = false;
  $('#batch-start').disabled = true;
  batchText.readOnly = true;
  renderBatch();
  await lookupMany(client, batchCeps, {
    signal: batchController.signal,
    onResult: (result, index) => {
      batchResults[index] = result;
      if (result.ok) history = pushHistory(history, result.address);
      renderBatch();
    },
  });
  const cancelled = batchController.signal.aborted;
  batchController = null;
  saveHistory(history);
  renderHistory();
  $('#batch-cancel').hidden = true;
  batchText.readOnly = false;
  updateDetected();
  renderBatch();
  toast(cancelled ? 'Consulta em lote cancelada' : 'Consulta em lote concluída');
});

$('#batch-cancel').addEventListener('click', () => batchController?.abort());

$('#batch-export').addEventListener('click', () => {
  const blob = new Blob([batchToCSV(batchResults)], { type: 'text/csv;charset=utf-8' });
  const link = el('a');
  link.href = URL.createObjectURL(blob);
  link.download = `ceps-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

// ---------------------------------------------------------------- início

renderHistory();
setCepStatus('idle');
const fromUrl = new URL(window.location.href).searchParams.get('cep');
if (fromUrl && normalizeCep(fromUrl)) lookup(fromUrl);
