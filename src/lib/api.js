/**
 * Consulta de CEP com dois provedores públicos e sem chave:
 *
 * 1. ViaCEP    — https://viacep.com.br/ws/{cep}/json/
 *    CEP inexistente responde 200 com { "erro": true } (ou "true").
 *    Também faz a busca reversa: /ws/{UF}/{cidade}/{logradouro}/json/
 * 2. BrasilAPI — https://brasilapi.com.br/api/cep/v2/{cep}
 *    Agrega vários serviços; CEP inexistente responde 404.
 *
 * Se o ViaCEP falhar (rede, timeout, erro 5xx) ou não conhecer o CEP, a
 * BrasilAPI é consultada. "Não encontrado" e "serviço fora do ar" são
 * tratados como situações diferentes, com mensagens diferentes.
 */
import { UF_NAMES, normalizeCep } from './cep.js';

export const VIACEP_URL = 'https://viacep.com.br/ws';
export const BRASILAPI_URL = 'https://brasilapi.com.br/api/cep/v2';

export class CepError extends Error {
  /**
   * @param {string} message
   * @param {'invalid'|'not-found'|'network'|'timeout'|'http'|'unavailable'|'aborted'} kind
   */
  constructor(message, kind, details = {}) {
    super(message, { cause: details.cause });
    this.name = 'CepError';
    this.kind = kind;
    this.status = details.status;
    this.failures = details.failures ?? [];
  }
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

export function fromViaCep(raw) {
  const cep = normalizeCep(raw?.cep);
  if (!cep || !str(raw.localidade) || !UF_NAMES[raw.uf]) return null;
  return {
    cep,
    street: str(raw.logradouro),
    complement: str(raw.complemento),
    neighborhood: str(raw.bairro),
    city: str(raw.localidade),
    state: raw.uf,
    stateName: str(raw.estado) || UF_NAMES[raw.uf],
    region: str(raw.regiao),
    ibge: /^\d{7}$/.test(raw.ibge) ? raw.ibge : '',
    ddd: /^\d{2}$/.test(raw.ddd) ? raw.ddd : '',
    location: null,
    source: 'ViaCEP',
  };
}

export function fromBrasilApi(raw) {
  const cep = normalizeCep(raw?.cep);
  if (!cep || !str(raw.city) || !UF_NAMES[raw.state]) return null;
  const coords = raw.location?.coordinates ?? {};
  const latitude = Number.parseFloat(coords.latitude);
  const longitude = Number.parseFloat(coords.longitude);
  const hasLocation =
    Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  return {
    cep,
    street: str(raw.street),
    complement: '',
    neighborhood: str(raw.neighborhood),
    city: str(raw.city),
    state: raw.state,
    stateName: UF_NAMES[raw.state],
    region: '',
    ibge: '',
    ddd: '',
    location: hasLocation ? { latitude, longitude } : null,
    source: 'BrasilAPI',
  };
}

const isViaCepNotFound = (body) => body && (body.erro === true || body.erro === 'true');

export function createCepClient({
  fetchImpl = (...args) => globalThis.fetch(...args),
  viaCepUrl = VIACEP_URL,
  brasilApiUrl = BRASILAPI_URL,
  timeoutMs = 6000,
} = {}) {
  async function getJson(url, { signal, service }) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) controller.abort();
    try {
      let response;
      try {
        response = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      } catch (error) {
        if (timedOut) throw new CepError(`${service} demorou demais para responder.`, 'timeout', { cause: error });
        if (controller.signal.aborted) throw new CepError('Consulta cancelada.', 'aborted', { cause: error });
        throw new CepError(`Sem conexão com ${service}.`, 'network', { cause: error });
      }
      let body = null;
      try {
        body = await response.json();
      } catch (error) {
        if (response.ok) throw new CepError(`${service} enviou uma resposta inesperada.`, 'http', { cause: error, status: response.status });
      }
      return { status: response.status, ok: response.ok, body };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  const providers = [
    {
      name: 'ViaCEP',
      async lookup(cep, signal) {
        const res = await getJson(`${viaCepUrl}/${cep}/json/`, { signal, service: 'o ViaCEP' });
        if (!res.ok) throw new CepError(`O ViaCEP respondeu com erro ${res.status}.`, 'http', { status: res.status });
        if (isViaCepNotFound(res.body)) return null;
        const address = fromViaCep(res.body);
        if (!address) throw new CepError('O ViaCEP enviou um endereço em formato inesperado.', 'http');
        return address;
      },
    },
    {
      name: 'BrasilAPI',
      async lookup(cep, signal) {
        const res = await getJson(`${brasilApiUrl}/${cep}`, { signal, service: 'a BrasilAPI' });
        if (res.status === 404) return null;
        if (!res.ok) throw new CepError(`A BrasilAPI respondeu com erro ${res.status}.`, 'http', { status: res.status });
        const address = fromBrasilApi(res.body);
        if (!address) throw new CepError('A BrasilAPI enviou um endereço em formato inesperado.', 'http');
        return address;
      },
    },
  ];

  return {
    providers: providers.map((p) => p.name),

    /**
     * @returns {Promise<object>} endereço normalizado (com `source` e `fallback`)
     * @throws {CepError} invalid | not-found | unavailable | aborted
     */
    async lookup(input, { signal } = {}) {
      const cep = normalizeCep(input);
      if (!cep || cep === '00000000') throw new CepError('CEP inválido: use 8 dígitos.', 'invalid');
      const failures = [];
      let notFound = 0;
      for (const provider of providers) {
        try {
          const address = await provider.lookup(cep, signal);
          if (address) return { ...address, fallback: failures.length > 0 || notFound > 0 };
          notFound += 1;
        } catch (error) {
          if (error.kind === 'aborted') throw error;
          failures.push({ provider: provider.name, kind: error.kind, message: error.message });
        }
      }
      if (notFound > 0) {
        throw new CepError(`O CEP ${cep.slice(0, 5)}-${cep.slice(5)} não foi encontrado.`, 'not-found', { failures });
      }
      throw new CepError('Os serviços de CEP estão indisponíveis no momento. Verifique sua conexão e tente novamente.', 'unavailable', {
        failures,
      });
    },

    /** Busca reversa no ViaCEP (até 50 resultados, ordenados pela API). */
    async searchAddress({ uf, city, street }, { signal } = {}) {
      if (!UF_NAMES[uf]) throw new CepError('Estado inválido.', 'invalid');
      const path = [uf, city, street].map((part) => encodeURIComponent(String(part).trim())).join('/');
      const res = await getJson(`${viaCepUrl}/${path}/json/`, { signal, service: 'o ViaCEP' });
      if (res.status === 400) throw new CepError('Busca inválida: confira o estado, a cidade e o logradouro.', 'invalid');
      if (!res.ok) throw new CepError(`O ViaCEP respondeu com erro ${res.status}.`, 'http', { status: res.status });
      if (isViaCepNotFound(res.body)) return [];
      if (!Array.isArray(res.body)) throw new CepError('O ViaCEP enviou uma lista em formato inesperado.', 'http');
      return res.body.map(fromViaCep).filter(Boolean);
    },
  };
}

/**
 * Executa consultas em lote com concorrência limitada, para não sobrecarregar
 * serviços gratuitos. Chama `onResult` à medida que cada CEP termina.
 */
export async function lookupMany(client, ceps, { concurrency = 2, signal, onResult = () => {} } = {}) {
  const results = new Array(ceps.length);
  let next = 0;
  async function worker() {
    while (next < ceps.length) {
      if (signal?.aborted) return;
      const index = next++;
      const cep = ceps[index];
      try {
        results[index] = { cep, ok: true, address: await client.lookup(cep, { signal }) };
      } catch (error) {
        if (error.kind === 'aborted') return;
        results[index] = { cep, ok: false, kind: error.kind, message: error.message };
      }
      onResult(results[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ceps.length) }, worker));
  return results;
}
