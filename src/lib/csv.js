/** Exportação da consulta em lote para CSV (Excel em português). */
import { formatCep } from './cep.js';

/** Escapa a célula e neutraliza fórmulas (proteção contra CSV injection). */
export function cell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const HEADER = ['CEP', 'Situação', 'Logradouro', 'Complemento', 'Bairro', 'Cidade', 'UF', 'IBGE', 'DDD', 'Fonte'];

const STATUS = { 'not-found': 'Não encontrado', invalid: 'Inválido', unavailable: 'Serviço indisponível' };

export function batchToCSV(results) {
  const rows = results.filter(Boolean).map((r) =>
    r.ok
      ? [formatCep(r.cep), 'Encontrado', r.address.street, r.address.complement, r.address.neighborhood, r.address.city, r.address.state, r.address.ibge, r.address.ddd, r.address.source]
      : [formatCep(r.cep), STATUS[r.kind] ?? 'Erro', '', '', '', '', '', '', '', ''],
  );
  return '﻿' + [HEADER, ...rows].map((row) => row.map(cell).join(';')).join('\r\n') + '\r\n';
}
