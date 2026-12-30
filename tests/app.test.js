// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { HISTORY_KEY } from '../src/lib/history.js';

const html = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
const raw = (name) => readFileSync(path.resolve(__dirname, 'fixtures', name), 'utf8');
const $ = (s) => document.querySelector(s);

const requests = [];
const mode = { viacep: 'ok', brasilapi: 'ok' };

async function fakeFetch(url) {
  requests.push(String(url));
  const u = new URL(url);
  if (u.hostname === 'viacep.com.br') {
    if (mode.viacep === 'down') throw new TypeError('Failed to fetch');
    if (u.pathname.startsWith('/ws/SP/')) return new Response(raw('viacep-busca-paulista.json'));
    if (u.pathname.includes('01001000')) return new Response(raw('viacep-01001000.json'));
    const cep = u.pathname.split('/')[2];
    if (cep === '01310100') return new Response(JSON.stringify({ ...JSON.parse(raw('viacep-01001000.json')), cep: '01310-100', logradouro: 'Avenida Paulista', complemento: 'de 1 a 610 - lado par', bairro: 'Bela Vista' }));
    return new Response(raw('viacep-erro.json'));
  }
  if (mode.brasilapi === 'down') throw new TypeError('Failed to fetch');
  if (u.pathname.endsWith('01001000')) return new Response(raw('brasilapi-01001000.json'));
  return new Response(raw('brasilapi-404.json'), { status: 404 });
}

function typeCep(value) {
  const input = $('#cep-input');
  input.value = value;
  input.dispatchEvent(new InputEvent('input', { inputType: 'insertText' }));
}

beforeAll(async () => {
  document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
  globalThis.fetch = fakeFetch;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
  await import('../src/main.js');
});

describe('Postal', () => {
  it('começa sem consulta e sem histórico', () => {
    expect($('#cep-empty').hidden).toBe(false);
    expect($('#result').hidden).toBe(true);
    expect($('#history-empty').hidden).toBe(false);
  });

  it('valida antes de consultar', () => {
    $('#cep-input').value = '0100';
    $('#lookup-form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect($('#cep-error').textContent).toBe('Faltam 4 dígitos.');
    expect($('#cep-input').getAttribute('aria-invalid')).toBe('true');
    expect(requests).toHaveLength(0);
  });

  it('aplica a máscara e consulta sozinho ao completar 8 dígitos', async () => {
    typeCep('0100100');
    expect($('#cep-input').value).toBe('01001-00');
    expect(requests).toHaveLength(0);
    typeCep('01001000');
    await vi.waitFor(() => expect($('#result').hidden).toBe(false));
    expect($('#result-cep').textContent).toBe('01001-000');
    expect($('#result-address').textContent).toBe('Praça da Sé - lado ímparSéSão Paulo - SP');
    expect($('#f-ibge').textContent).toBe('3550308');
    expect($('#f-ddd').textContent).toBe('(11)');
    expect($('#pm-uf').textContent).toBe('SP');
    expect($('#result-source').textContent).toBe('Fonte: ViaCEP');
    expect($('#map-link').href).toContain('openstreetmap.org/search?query=Pra%C3%A7a');
    expect(new URL(location.href).searchParams.get('cep')).toBe('01001000');
  });

  it('guarda no histórico e copia endereço e CEP', async () => {
    expect(document.querySelectorAll('#history-list li')).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(HISTORY_KEY))[0].cep).toBe('01001000');
    $('#copy-address').click();
    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Praça da Sé - lado ímpar\nSé\nSão Paulo - SP\n01001-000'));
    $('#copy-cep').click();
    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('01001-000'));
    expect($('#toast').textContent).toBe('CEP copiado');
  });

  it('usa a BrasilAPI quando o ViaCEP está fora do ar e mostra a fonte', async () => {
    mode.viacep = 'down';
    $('#cep-input').value = '01001-000';
    $('#lookup-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#result-source').textContent).toContain('BrasilAPI'));
    expect($('#map-link').href).toContain('mlat=-23.5503');
    mode.viacep = 'ok';
  });

  it('mostra "não encontrado" para CEP inexistente', async () => {
    typeCep('99999-999');
    await vi.waitFor(() => expect($('#cep-status').dataset.kind).toBe('not-found'));
    expect($('#cep-notice-title').textContent).toBe('CEP não encontrado');
    expect($('#cep-retry').hidden).toBe(true);
  });

  it('mostra erro com "Tentar novamente" quando os dois serviços falham', async () => {
    mode.viacep = mode.brasilapi = 'down';
    typeCep('01310-100');
    await vi.waitFor(() => expect($('#cep-status').dataset.kind).toBe('error'));
    expect($('#cep-retry').hidden).toBe(false);
    mode.viacep = mode.brasilapi = 'ok';
    $('#cep-retry').click();
    await vi.waitFor(() => expect($('#result').hidden).toBe(false));
    expect($('#result-cep').textContent).toBe('01310-100');
  });

  it('reabre do histórico sem acessar a rede', async () => {
    const before = requests.length;
    const items = [...document.querySelectorAll('.history__open')];
    expect(items.map((b) => b.querySelector('.history__cep').textContent)).toEqual(['01310-100', '01001-000']);
    items[1].click();
    await vi.waitFor(() => expect($('#result-cep').textContent).toBe('01001-000'));
    expect(requests.length).toBe(before);
    document.querySelector('.history__remove').click();
    expect(document.querySelectorAll('#history-list li')).toHaveLength(1);
  });

  it('navega entre as abas pelo teclado', () => {
    $('#tab-cep').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect($('#tab-address').getAttribute('aria-selected')).toBe('true');
    expect($('#panel-address').hidden).toBe(false);
    expect($('#panel-cep').hidden).toBe(true);
  });

  it('busca CEPs pelo endereço, com validação e filtro', async () => {
    $('#address-form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect($('#uf-error').textContent).toBe('Escolha o estado.');
    $('#uf').value = 'SP';
    $('#city').value = 'São Paulo';
    $('#street').value = 'Paulista';
    $('#address-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#address-results').hidden).toBe(false));
    expect(requests.at(-1)).toBe('https://viacep.com.br/ws/SP/S%C3%A3o%20Paulo/Paulista/json/');
    expect(document.querySelectorAll('#address-rows tr')).toHaveLength(6);
    $('#address-filter').value = 'cerqueira';
    $('#address-filter').dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('#address-rows tr')).toHaveLength(2);
    expect($('#address-count').textContent).toBe('6 CEPs encontrados · 2 no filtro');

    document.querySelector('#address-rows .link').click();
    expect($('#panel-cep').hidden).toBe(false);
    expect($('#result-cep').textContent).toBe('01311-100');
  });

  it('consulta em lote e exporta CSV', async () => {
    $('#tab-batch').click();
    const text = $('#batch-text');
    text.value = 'Matriz 01001-000\nFilial 99999999\nrepetido 01001000';
    text.dispatchEvent(new Event('input'));
    expect($('#batch-detected').textContent).toBe('2 CEPs encontrados.');
    expect($('#batch-start').textContent).toBe('Consultar 2');

    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    $('#batch-start').click();
    await vi.waitFor(() => expect($('#batch-summary').textContent).toBe('2 de 2 consultados · 1 encontrado · 1 com problema'));
    await vi.waitFor(() => expect($('#batch-export').disabled).toBe(false));
    const badges = [...document.querySelectorAll('#batch-rows .badge')].map((b) => b.textContent);
    expect(badges).toEqual(['Encontrado', 'Não encontrado']);
    $('#batch-export').click();
    const blob = URL.createObjectURL.mock.calls[0][0];
    expect(await blob.text()).toContain('99999-999;Não encontrado');
  });
});
