/**
 * Histórico das últimas consultas (localStorage), com validação ao carregar.
 */
import { UF_NAMES, normalizeCep } from './cep.js';

export const HISTORY_KEY = 'postal:history:v1';
export const HISTORY_LIMIT = 12;

const text = (v, max = 160) => (typeof v === 'string' ? v.slice(0, max) : '');

export function sanitizeEntry(raw) {
  const cep = normalizeCep(raw?.cep);
  if (!cep || !UF_NAMES[raw.state] || !text(raw.city)) return null;
  const lat = raw.location?.latitude;
  const lon = raw.location?.longitude;
  return {
    cep,
    street: text(raw.street),
    complement: text(raw.complement),
    neighborhood: text(raw.neighborhood),
    city: text(raw.city),
    state: raw.state,
    stateName: UF_NAMES[raw.state],
    region: text(raw.region, 40),
    ibge: /^\d{7}$/.test(raw.ibge) ? raw.ibge : '',
    ddd: /^\d{2}$/.test(raw.ddd) ? raw.ddd : '',
    location: Number.isFinite(lat) && Number.isFinite(lon) ? { latitude: lat, longitude: lon } : null,
    source: raw.source === 'BrasilAPI' ? 'BrasilAPI' : 'ViaCEP',
    viewedAt: Number.isFinite(raw.viewedAt) ? raw.viewedAt : 0,
  };
}

export function loadHistory(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage?.getItem(HISTORY_KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list
      .map(sanitizeEntry)
      .filter((e) => e && !seen.has(e.cep) && seen.add(e.cep))
      .slice(0, HISTORY_LIMIT);
  } catch {
    return [];
  }
}

export function saveHistory(list, storage = globalThis.localStorage) {
  try {
    storage?.setItem(HISTORY_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Coloca o endereço no topo, sem duplicar, respeitando o limite. */
export function pushHistory(list, address, now = Date.now()) {
  const { fallback, ...entry } = address;
  return [{ ...entry, viewedAt: now }, ...list.filter((e) => e.cep !== address.cep)].slice(0, HISTORY_LIMIT);
}

export function removeFromHistory(list, cep) {
  return list.filter((e) => e.cep !== cep);
}
