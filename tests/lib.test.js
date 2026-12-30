import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { addressLines, addressOneLine, addressText, filterResults, fold, isCityWideCep, mapUrl } from '../src/lib/address.js';
import { fromBrasilApi, fromViaCep } from '../src/lib/api.js';
import { UFS, cepProblem, extractCeps, formatCep, maskCep, normalizeCep, validateAddressQuery } from '../src/lib/cep.js';
import { batchToCSV, cell } from '../src/lib/csv.js';
import { HISTORY_KEY, HISTORY_LIMIT, loadHistory, pushHistory, removeFromHistory, saveHistory } from '../src/lib/history.js';

const fixture = (name) => JSON.parse(readFileSync(path.resolve(__dirname, 'fixtures', name), 'utf8'));
const se = fromViaCep(fixture('viacep-01001000.json'));

describe('CEP', () => {
  it('normaliza entradas com ou sem pontuação', () => {
    expect(normalizeCep('01001-000')).toBe('01001000');
    expect(normalizeCep('CEP: 01.001-000')).toBe('01001000');
    expect(normalizeCep('0100100')).toBeNull();
    expect(normalizeCep(undefined)).toBeNull();
  });

  it('explica o problema de entradas inválidas', () => {
    expect(cepProblem('')).toBe('Digite um CEP.');
    expect(cepProblem('0100')).toBe('Faltam 4 dígitos.');
    expect(cepProblem('0100100')).toBe('Falta 1 dígito.');
    expect(cepProblem('010010001')).toBe('O CEP tem 8 dígitos.');
    expect(cepProblem('0100a-000')).toBe('Use apenas números (o hífen é opcional).');
    expect(cepProblem('00000-000')).toBe('CEP inválido.');
    expect(cepProblem('CEP: 01001-000')).toBeNull();
    expect(cepProblem('01001 000')).toBeNull();
  });

  it('formata e aplica a máscara mantendo o cursor', () => {
    expect(formatCep('01001000')).toBe('01001-000');
    expect(formatCep('0100')).toBe('0100');
    expect(maskCep('010010')).toEqual({ value: '01001-0', caret: 7 });
    expect(maskCep('01001-0009', 10)).toEqual({ value: '01001-000', caret: 9 });
    expect(maskCep('0100100', 3)).toEqual({ value: '01001-00', caret: 3 });
  });

  it('encontra CEPs distintos em texto livre', () => {
    const text = 'Loja 1: 01001-000\nLoja 2 01310100, 01310.100; tel 11 99999-0000, pedido 1234567890, 00000-000, 13400 000';
    expect(extractCeps(text)).toEqual(['01001000', '01310100', '13400000']);
    expect(extractCeps('')).toEqual([]);
  });

  it('valida a busca por endereço com as regras do ViaCEP', () => {
    expect(UFS).toHaveLength(27);
    expect(validateAddressQuery({ uf: 'SP', city: ' São Paulo ', street: 'Paulista' })).toMatchObject({ valid: true, value: { city: 'São Paulo' } });
    const bad = validateAddressQuery({ uf: 'XX', city: 'Sa', street: 'a/b' });
    expect(bad.valid).toBe(false);
    expect(Object.keys(bad.errors).sort()).toEqual(['city', 'street', 'uf']);
  });
});

describe('normalização das respostas', () => {
  it('ViaCEP', () => {
    expect(se).toEqual({
      cep: '01001000', street: 'Praça da Sé', complement: 'lado ímpar', neighborhood: 'Sé', city: 'São Paulo',
      state: 'SP', stateName: 'São Paulo', region: 'Sudeste', ibge: '3550308', ddd: '11', location: null, source: 'ViaCEP',
    });
    expect(fromViaCep({ cep: '01001-000', uf: 'ZZ', localidade: 'X' })).toBeNull();
    // respostas antigas sem "estado" e "regiao"
    expect(fromViaCep({ cep: '69900-000', uf: 'AC', localidade: 'Rio Branco', ibge: '1200401' })).toMatchObject({ stateName: 'Acre', region: '', street: '' });
  });

  it('BrasilAPI, com e sem coordenadas', () => {
    const b = fromBrasilApi(fixture('brasilapi-01001000.json'));
    expect(b).toMatchObject({ cep: '01001000', street: 'Praça da Sé', city: 'São Paulo', state: 'SP', source: 'BrasilAPI' });
    expect(b.location).toEqual({ latitude: -23.5503, longitude: -46.6339 });
    const noCoords = fromBrasilApi({ ...fixture('brasilapi-01001000.json'), location: { type: 'Point', coordinates: {} } });
    expect(noCoords.location).toBeNull();
    expect(fromBrasilApi({ cep: '1', state: 'SP', city: 'X' })).toBeNull();
  });
});

describe('endereço', () => {
  it('monta etiqueta, linha única e texto para copiar', () => {
    expect(addressLines(se)).toEqual(['Praça da Sé - lado ímpar', 'Sé', 'São Paulo - SP', '01001-000']);
    expect(addressOneLine(se)).toBe('Praça da Sé, Sé, São Paulo - SP, 01001-000');
    expect(addressText(se).split('\n')).toHaveLength(4);
  });

  it('identifica CEP único de cidade', () => {
    expect(isCityWideCep(se)).toBe(false);
    expect(isCityWideCep({ ...se, street: '', neighborhood: '' })).toBe(true);
    expect(addressLines({ ...se, street: '', complement: '', neighborhood: '' })).toEqual(['São Paulo - SP', '01001-000']);
  });

  it('gera link do OpenStreetMap por coordenada ou por busca', () => {
    expect(mapUrl({ ...se, location: { latitude: -23.5503, longitude: -46.6339 } })).toBe(
      'https://www.openstreetmap.org/?mlat=-23.5503&mlon=-46.6339#map=17/-23.5503/-46.6339',
    );
    expect(mapUrl(se)).toBe('https://www.openstreetmap.org/search?query=Pra%C3%A7a%20da%20S%C3%A9%2C%20S%C3%A9%2C%20S%C3%A3o%20Paulo%2C%20SP%2C%20Brasil');
  });

  it('filtra resultados ignorando acentos', () => {
    const list = fixture('viacep-busca-paulista.json').map(fromViaCep);
    expect(filterResults(list, 'cerqueira cesar')).toHaveLength(2);
    expect(filterResults(list, '01310')).toHaveLength(3);
    expect(filterResults(list, '  ')).toHaveLength(6);
    expect(fold('  ÍMPAR ')).toBe('impar');
  });
});

describe('histórico', () => {
  function memoryStorage() {
    const data = new Map();
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
  }

  it('coloca o último no topo, sem duplicar e com limite', () => {
    let list = [];
    for (let i = 0; i < HISTORY_LIMIT + 3; i += 1) list = pushHistory(list, { ...se, cep: String(10000000 + i) }, i);
    expect(list).toHaveLength(HISTORY_LIMIT);
    list = pushHistory(list, { ...se, cep: String(10000000 + 5), fallback: true }, 99);
    expect(list[0]).toMatchObject({ cep: '10000005', viewedAt: 99 });
    expect(list[0]).not.toHaveProperty('fallback');
    expect(list.filter((e) => e.cep === '10000005')).toHaveLength(1);
    expect(removeFromHistory(list, '10000005')).toHaveLength(HISTORY_LIMIT - 1);
  });

  it('salva, recarrega e descarta entradas adulteradas', () => {
    const storage = memoryStorage();
    saveHistory(pushHistory([], se, 1), storage);
    expect(loadHistory(storage)[0]).toMatchObject({ cep: '01001000', city: 'São Paulo' });
    storage.setItem(HISTORY_KEY, JSON.stringify([{ cep: 'x' }, { ...se, state: '<b>' }, se, se, 'lixo']));
    expect(loadHistory(storage)).toHaveLength(1);
    storage.setItem(HISTORY_KEY, '{');
    expect(loadHistory(storage)).toEqual([]);
  });
});

describe('CSV', () => {
  it('exporta com BOM, ponto e vírgula e situação de cada CEP', () => {
    const csv = batchToCSV([
      { cep: '01001000', ok: true, address: se },
      { cep: '99999999', ok: false, kind: 'not-found' },
      undefined,
    ]);
    const lines = csv.split('\r\n');
    expect(csv.startsWith('﻿CEP;Situação')).toBe(true);
    expect(lines[1]).toBe('01001-000;Encontrado;Praça da Sé;lado ímpar;Sé;São Paulo;SP;3550308;11;ViaCEP');
    expect(lines[2]).toBe('99999-999;Não encontrado;;;;;;;;');
    expect(lines).toHaveLength(4);
  });

  it('neutraliza fórmulas e escapa separadores', () => {
    expect(cell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(cell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(cell('a;b')).toBe('"a;b"');
  });
});
