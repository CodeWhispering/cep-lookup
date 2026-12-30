/**
 * Regras do CEP (Código de Endereçamento Postal): 8 dígitos, exibidos como 00000-000.
 */

/** Extrai os dígitos de um texto e devolve o CEP com 8 dígitos, ou null. */
export function normalizeCep(input) {
  const digits = String(input ?? '').replace(/\D/g, '');
  return digits.length === 8 ? digits : null;
}

/** Explica por que um texto não é um CEP válido (ou null se for válido). */
export function cepProblem(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return 'Digite um CEP.';
  if (/[^\d\s.\-]/.test(raw.replace(/^cep:?\s*/i, ''))) return 'Use apenas números (o hífen é opcional).';
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8) {
    const n = 8 - digits.length;
    return n === 1 ? 'Falta 1 dígito.' : `Faltam ${n} dígitos.`;
  }
  if (digits.length > 8) return 'O CEP tem 8 dígitos.';
  if (/^0{8}$/.test(digits)) return 'CEP inválido.';
  return null;
}

export function formatCep(digits) {
  const d = String(digits ?? '').replace(/\D/g, '').slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/** Máscara durante a digitação, preservando a posição do cursor em relação aos dígitos. */
export function maskCep(value, caret = value.length) {
  const digitsBefore = value.slice(0, caret).replace(/\D/g, '').length;
  const masked = formatCep(value);
  let pos = 0;
  let seen = 0;
  while (pos < masked.length && seen < digitsBefore) {
    if (/\d/.test(masked[pos])) seen += 1;
    pos += 1;
  }
  return { value: masked, caret: pos };
}

/** Todos os CEPs distintos de um texto livre (para a consulta em lote). */
export function extractCeps(text) {
  const found = new Set();
  for (const match of String(text ?? '').matchAll(/(?<!\d)(\d{5})[-.\s]?(\d{3})(?!\d)/g)) {
    const cep = match[1] + match[2];
    if (!/^0{8}$/.test(cep)) found.add(cep);
  }
  return [...found];
}

/** Unidades federativas, para a busca por endereço. */
export const UFS = [
  ['AC', 'Acre'], ['AL', 'Alagoas'], ['AP', 'Amapá'], ['AM', 'Amazonas'], ['BA', 'Bahia'], ['CE', 'Ceará'],
  ['DF', 'Distrito Federal'], ['ES', 'Espírito Santo'], ['GO', 'Goiás'], ['MA', 'Maranhão'], ['MT', 'Mato Grosso'],
  ['MS', 'Mato Grosso do Sul'], ['MG', 'Minas Gerais'], ['PA', 'Pará'], ['PB', 'Paraíba'], ['PR', 'Paraná'],
  ['PE', 'Pernambuco'], ['PI', 'Piauí'], ['RJ', 'Rio de Janeiro'], ['RN', 'Rio Grande do Norte'],
  ['RS', 'Rio Grande do Sul'], ['RO', 'Rondônia'], ['RR', 'Roraima'], ['SC', 'Santa Catarina'], ['SP', 'São Paulo'],
  ['SE', 'Sergipe'], ['TO', 'Tocantins'],
];
export const UF_NAMES = Object.fromEntries(UFS);

/** Valida o formulário de busca reversa conforme as regras do ViaCEP (mínimo de 3 letras). */
export function validateAddressQuery({ uf, city, street }) {
  const errors = {};
  if (!UF_NAMES[uf]) errors.uf = 'Escolha o estado.';
  const c = String(city ?? '').trim();
  const s = String(street ?? '').trim();
  if (c.length < 3) errors.city = 'Digite ao menos 3 letras da cidade.';
  if (s.length < 3) errors.street = 'Digite ao menos 3 letras do logradouro.';
  if (/[\/\\?#%]/.test(c)) errors.city = 'Remova caracteres especiais.';
  if (/[\/\\?#%]/.test(s)) errors.street = 'Remova caracteres especiais.';
  return { valid: Object.keys(errors).length === 0, errors, value: { uf, city: c, street: s } };
}
