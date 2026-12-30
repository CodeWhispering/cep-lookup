/** Formatação de endereços e links de mapa. */
import { formatCep } from './cep.js';

/** Linhas de etiqueta: "Praça da Sé - lado ímpar" / "Sé" / "São Paulo - SP" / "01001-000". */
export function addressLines(a) {
  const street = [a.street, a.complement].filter(Boolean).join(' - ');
  return [street, a.neighborhood, `${a.city} - ${a.state}`, formatCep(a.cep)].filter(Boolean);
}

export function addressText(a) {
  return addressLines(a).join('\n');
}

/** Endereço em uma linha, como se escreve em formulários. */
export function addressOneLine(a) {
  return [a.street, a.neighborhood, `${a.city} - ${a.state}`, formatCep(a.cep)].filter(Boolean).join(', ');
}

/** Link do OpenStreetMap: coordenadas quando houver, senão busca pelo endereço. */
export function mapUrl(a) {
  if (a.location && Number.isFinite(a.location.latitude) && Number.isFinite(a.location.longitude)) {
    const { latitude, longitude } = a.location;
    return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`;
  }
  const query = [a.street, a.neighborhood, a.city, a.state, 'Brasil'].filter(Boolean).join(', ');
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(query)}`;
}

/** CEP "geral" (cidade com um único CEP): não tem logradouro nem bairro. */
export function isCityWideCep(a) {
  return !a.street && !a.neighborhood;
}

/** Filtra resultados da busca reversa por bairro ou complemento. */
export function filterResults(results, term) {
  const t = fold(term);
  if (!t) return results;
  return results.filter((r) => fold(`${r.street} ${r.complement} ${r.neighborhood} ${r.cep}`).includes(t));
}

export function fold(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}
