import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CepError, createCepClient, lookupMany } from '../src/lib/api.js';

const raw = (name) => readFileSync(path.resolve(__dirname, 'fixtures', name), 'utf8');
const json = (name, status = 200) => new Response(raw(name), { status, headers: { 'Content-Type': 'application/json' } });
const offline = () => Promise.reject(new TypeError('Failed to fetch'));

/** fetch falso que responde conforme o host. */
function router(handlers) {
  const calls = [];
  const fetchImpl = vi.fn(async (url, init) => {
    calls.push(String(url));
    const host = new URL(url).hostname.includes('viacep') ? 'viacep' : 'brasilapi';
    return handlers[host](url, init);
  });
  return { fetchImpl, calls };
}

describe('lookup', () => {
  it('usa o ViaCEP primeiro', async () => {
    const { fetchImpl, calls } = router({ viacep: () => json('viacep-01001000.json'), brasilapi: offline });
    const a = await createCepClient({ fetchImpl }).lookup('01001-000');
    expect(calls).toEqual(['https://viacep.com.br/ws/01001000/json/']);
    expect(a).toMatchObject({ source: 'ViaCEP', fallback: false, street: 'Praça da Sé', ddd: '11' });
  });

  it('cai para a BrasilAPI quando o ViaCEP está fora do ar', async () => {
    const { fetchImpl, calls } = router({ viacep: offline, brasilapi: () => json('brasilapi-01001000.json') });
    const a = await createCepClient({ fetchImpl }).lookup('01001000');
    expect(calls[1]).toBe('https://brasilapi.com.br/api/cep/v2/01001000');
    expect(a).toMatchObject({ source: 'BrasilAPI', fallback: true, location: { latitude: -23.5503 } });
  });

  it('cai para a BrasilAPI em erro 5xx e em resposta inválida do ViaCEP', async () => {
    for (const bad of [() => new Response('erro', { status: 502 }), () => new Response('<html>', { status: 200 })]) {
      const { fetchImpl } = router({ viacep: bad, brasilapi: () => json('brasilapi-01001000.json') });
      expect((await createCepClient({ fetchImpl }).lookup('01001000')).source).toBe('BrasilAPI');
    }
  });

  it('consulta a BrasilAPI quando o ViaCEP não conhece o CEP', async () => {
    const { fetchImpl } = router({ viacep: () => json('viacep-erro.json'), brasilapi: () => json('brasilapi-01001000.json') });
    expect(await createCepClient({ fetchImpl }).lookup('01001000')).toMatchObject({ source: 'BrasilAPI', fallback: true });
  });

  it('diferencia "não encontrado" (erro: true / "true" + 404) de serviço indisponível', async () => {
    for (const body of ['{"erro":true}', '{"erro":"true"}']) {
      const { fetchImpl } = router({ viacep: async () => new Response(body), brasilapi: () => json('brasilapi-404.json', 404) });
      const error = await createCepClient({ fetchImpl }).lookup('99999999').catch((e) => e);
      expect(error).toBeInstanceOf(CepError);
      expect(error.kind).toBe('not-found');
      expect(error.message).toBe('O CEP 99999-999 não foi encontrado.');
      expect(error.failures).toEqual([]);
    }

    const { fetchImpl } = router({ viacep: offline, brasilapi: offline });
    const down = await createCepClient({ fetchImpl }).lookup('01001000').catch((e) => e);
    expect(down.kind).toBe('unavailable');
    expect(down.failures.map((f) => f.kind)).toEqual(['network', 'network']);
  });

  it('se um serviço diz "não existe" e o outro falha, informa "não encontrado" com a falha registrada', async () => {
    const { fetchImpl } = router({ viacep: () => json('viacep-erro.json'), brasilapi: offline });
    const error = await createCepClient({ fetchImpl }).lookup('99999999').catch((e) => e);
    expect(error.kind).toBe('not-found');
    expect(error.failures).toHaveLength(1);
  });

  it('não chama a rede para CEP inválido', async () => {
    const fetchImpl = vi.fn();
    const client = createCepClient({ fetchImpl });
    await expect(client.lookup('123')).rejects.toMatchObject({ kind: 'invalid' });
    await expect(client.lookup('00000000')).rejects.toMatchObject({ kind: 'invalid' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('respeita o tempo limite e o cancelamento', async () => {
    const hang = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('abort'))));
    const slow = createCepClient({ timeoutMs: 15, fetchImpl: hang });
    const error = await slow.lookup('01001000').catch((e) => e);
    expect(error.kind).toBe('unavailable');
    expect(error.failures.map((f) => f.kind)).toEqual(['timeout', 'timeout']);

    const controller = new AbortController();
    const pending = createCepClient({ fetchImpl: hang }).lookup('01001000', { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('searchAddress', () => {
  it('monta a URL com partes codificadas e normaliza a lista', async () => {
    const { fetchImpl, calls } = router({ viacep: () => json('viacep-busca-paulista.json') });
    const list = await createCepClient({ fetchImpl }).searchAddress({ uf: 'SP', city: 'São Paulo', street: 'Paulista' });
    expect(calls[0]).toBe('https://viacep.com.br/ws/SP/S%C3%A3o%20Paulo/Paulista/json/');
    expect(list).toHaveLength(6);
    expect(list[0]).toMatchObject({ cep: '01310100', complement: 'de 1 a 610 - lado par' });
  });

  it('lista vazia, erro 400 e formato inesperado', async () => {
    const empty = router({ viacep: async () => new Response('[]') });
    expect(await createCepClient({ fetchImpl: empty.fetchImpl }).searchAddress({ uf: 'SP', city: 'Xyz', street: 'Abc' })).toEqual([]);
    const bad = router({ viacep: async () => new Response('Bad Request', { status: 400 }) });
    await expect(createCepClient({ fetchImpl: bad.fetchImpl }).searchAddress({ uf: 'SP', city: 'Ab', street: 'Cd' })).rejects.toMatchObject({ kind: 'invalid' });
    const weird = router({ viacep: async () => new Response('{"a":1}') });
    await expect(createCepClient({ fetchImpl: weird.fetchImpl }).searchAddress({ uf: 'SP', city: 'Abc', street: 'Def' })).rejects.toMatchObject({ kind: 'http' });
    await expect(createCepClient({ fetchImpl: vi.fn() }).searchAddress({ uf: 'ZZ', city: 'Abc', street: 'Def' })).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('lookupMany', () => {
  it('consulta com concorrência limitada e mantém a ordem', async () => {
    let running = 0;
    let peak = 0;
    const client = {
      async lookup(cep) {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 5));
        running -= 1;
        if (cep === '99999999') throw new CepError('não', 'not-found');
        return { cep };
      },
    };
    const seen = [];
    const results = await lookupMany(client, ['01001000', '99999999', '01310100', '01311000'], { onResult: (r) => seen.push(r.cep) });
    expect(peak).toBe(2);
    expect(results.map((r) => r.ok)).toEqual([true, false, true, true]);
    expect(results[1]).toMatchObject({ kind: 'not-found' });
    expect(seen).toHaveLength(4);
  });

  it('para ao cancelar', async () => {
    const controller = new AbortController();
    const client = {
      async lookup(cep) {
        await new Promise((r) => setTimeout(r, 5));
        controller.abort();
        return { cep };
      },
    };
    const results = await lookupMany(client, ['1', '2', '3', '4', '5'], { concurrency: 1, signal: controller.signal });
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
