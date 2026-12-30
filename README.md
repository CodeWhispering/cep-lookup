![Postal — Consulta de CEP](.github/banner.png)

# Postal — Consulta de CEP

[![Testes](https://github.com/CodeWhispering/cep-lookup/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/cep-lookup/actions/workflows/testes.yml)

Consulta de CEP com **dois provedores e fallback automático** (ViaCEP → BrasilAPI), **busca do CEP pelo endereço**, **consulta em lote** com exportação para CSV, histórico e link para o mapa. Sem chave de API e sem backend.

![Postal — desktop](screenshots/desktop.png)

## O problema

Cadastros de clientes, fretes e notas fiscais dependem de CEP certo. Na prática, alguém digita o CEP num site, copia rua e bairro à mão e repete isso dezenas de vezes. Quando o serviço de CEP sai do ar, o trabalho para. O Postal resolve os três casos do dia a dia: descobrir o endereço de um CEP, descobrir o CEP de um endereço e validar uma lista inteira de uma vez. Se um provedor falha, ele tenta o outro.

## Funcionalidades

**Por CEP**
- Máscara `00000-000` enquanto digita; aceita colar `CEP: 01.001-000` ou o CEP no meio de um texto
- Consulta automática ao completar 8 dígitos, com validação explicada ("Faltam 3 dígitos", "Use apenas números")
- **Fallback**: se o ViaCEP estiver fora do ar, demorar mais de 6 s, responder erro 5xx ou não conhecer o CEP, a BrasilAPI é consultada. A fonte usada aparece no resultado.
- **"Não encontrado" ≠ "serviço indisponível"**: mensagens e ações diferentes (só o segundo oferece "Tentar novamente")
- Resultado com logradouro, complemento, bairro, cidade, estado, região, código IBGE e DDD
- Aviso para **CEP único de cidade** (municípios sem CEP por logradouro)
- Copiar endereço formatado ou só o CEP (Clipboard API com alternativa para navegadores antigos)
- **Ver no mapa** (OpenStreetMap): pelas coordenadas, quando a BrasilAPI as fornece, ou pela busca do endereço
- Link compartilhável: `?cep=01001000` abre direto no resultado
- Histórico dos últimos 12 CEPs, salvo no navegador; reabrir do histórico não usa a rede

**Por endereço**
- UF + cidade + logradouro (mínimo de 3 letras, regra do ViaCEP), até 50 resultados
- Filtro instantâneo por bairro, faixa de numeração ou CEP, sem diferenciar acentos
- Clique no CEP para abrir o resultado completo

**Em lote**
- Cole qualquer texto: os CEPs são extraídos e repetidos são ignorados (limite de 50)
- Consultas **duas de cada vez**, para não sobrecarregar serviços gratuitos, com barra de progresso e botão Cancelar
- **Exportar CSV** para o Excel (ponto e vírgula, UTF-8 com BOM e proteção contra *CSV injection*)

Também: abas acessíveis por teclado (← → Home End), tabelas que viram cartões no celular e foco visível.

## Tecnologias

- **JavaScript (ES Modules)**, sem framework
- **Vite** e **Vitest** (com jsdom)
- Fetch API com `AbortController` (timeout e cancelamento), Clipboard API, Blob para o CSV
- Fontes Fraunces, DM Sans e DM Mono via `@fontsource`

## APIs usadas

| Uso | Endpoint | Observação |
|---|---|---|
| CEP (principal) | `GET https://viacep.com.br/ws/{cep}/json/` | CEP inexistente responde `{"erro": true}` com status 200 |
| CEP (reserva) | `GET https://brasilapi.com.br/api/cep/v2/{cep}` | CEP inexistente responde 404; pode trazer coordenadas |
| Busca por endereço | `GET https://viacep.com.br/ws/{UF}/{cidade}/{logradouro}/json/` | Até 50 resultados |

Ambas são públicas, gratuitas e sem chave. Por educação com os serviços, o app não refaz consultas do histórico e limita o lote a 50 CEPs com 2 consultas simultâneas.

## Estrutura

```
cep-lookup/
├── index.html
├── public/favicon.svg
├── src/
│   ├── main.js          # Abas, formulários e renderização
│   ├── style.css
│   └── lib/
│       ├── api.js       # Provedores, fallback, erros tipados e consulta em lote
│       ├── cep.js       # Validação, máscara, extração de CEPs e UFs
│       ├── address.js   # Formatação do endereço, link do mapa e filtro
│       ├── history.js   # Histórico validado no localStorage
│       └── csv.js       # Exportação para CSV
├── tests/               # Vitest + fixtures no formato das APIs
└── screenshots/
```

## Instalação e execução

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto.

Requisitos: **Node.js 20+** e npm. Não há variáveis de ambiente.

```bash
git clone https://github.com/CodeWhispering/cep-lookup.git
cd cep-lookup
npm install
npm run dev       # http://localhost:5173
npm run build     # gera dist/
npm run preview
```

## Testes

```bash
npm test
```

38 testes, sem acesso à internet (o `fetch` é simulado com as respostas de `tests/fixtures/`):

- regras do CEP: normalização, mensagens de validação, máscara com posição do cursor e extração em texto livre;
- cliente: ordem dos provedores, fallback por falha de rede, erro 5xx, JSON inválido e CEP desconhecido; `erro: true` e `erro: "true"`; diferença entre "não encontrado" e "indisponível"; timeout e cancelamento; busca reversa (URL codificada, lista vazia, erro 400);
- consulta em lote com concorrência máxima de 2 e cancelamento;
- histórico (limite, duplicados, dados adulterados) e CSV (BOM, fórmulas neutralizadas);
- a interface completa em jsdom: máscara e consulta automática, cópia, fallback, erros, histórico, abas pelo teclado, busca por endereço com filtro e lote com exportação.

## Exemplos de uso

| Entrada | Resultado |
|---|---|
| `01001000` | Praça da Sé - lado ímpar, Sé, São Paulo - SP · IBGE 3550308 · DDD 11 |
| `0100` | "Faltam 4 dígitos." (nenhuma requisição é feita) |
| `99999-999` | "CEP não encontrado" + sugestão de buscar pelo endereço |
| SP / São Paulo / Paulista | Lista de CEPs da avenida por faixa de numeração |
| Texto com 3 CEPs no lote | Tabela com a situação de cada um + CSV |

## Capturas de tela

| Busca por endereço | Lote | Não encontrado |
|---|---|---|
| ![Endereço](screenshots/address.png) | ![Lote](screenshots/batch.png) | ![Não encontrado](screenshots/not-found.png) |

| Mobile | Lote no mobile |
|---|---|
| ![Mobile](screenshots/mobile.png) | ![Lote mobile](screenshots/mobile-batch.png) |

> As capturas foram geradas por um teste automatizado num ambiente sem acesso à internet, com respostas simuladas no formato oficial do ViaCEP e da BrasilAPI. O CEP 01001-000 corresponde à resposta pública conhecida; as faixas de numeração da Avenida Paulista são ilustrativas. Com `npm run dev`, o app consulta os serviços reais.

## Licença

MIT
