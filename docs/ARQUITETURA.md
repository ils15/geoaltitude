# Arquitetura

Este documento explica **como** o OpenGeoaltitude funciona e **por que** cada decisão foi tomada. O README responde "o que é e como rodar"; aqui está o modelo mental para mexer no código sem quebrar as invariantes que sustentam o produto.

## 1. Visão geral: SPA estática, sem backend

O produto é uma Single Page Application que gera um `dist/` estático, publicado no GitHub Pages. Não existe servidor de aplicação, banco de dados, autenticação nem chave de API.

```mermaid
flowchart LR
  U[Usuário] -->|CSV, KML, GeoJSON, XLSX, SHP| UI[React SPA]
  UI --> LIB[src/lib puro]
  LIB -->|GET /hgeohnor| IBGE[(API hgeoHNOR - IBGE)]
  LIB -->|elevação do terreno| OM[(Open-Meteo)]
  LIB -->|endereço| NOM[(Nominatim/OSM)]
  UI -->|tiles do mapa| MAP[(OSM, ArcGIS, OpenTopoMap)]
  UI -->|histórico e tema| LS[(localStorage)]
  UI -->|projeto| FILE[(.geoalt.json local)]
  UI --> SW[Service Worker/PWA]
```

**Por que sem backend:** a conversão `H = h − ζ` é aritmética pura e o modelo oficial é público; um servidor só adicionaria custo, latência e um ponto de retenção de dados. O navegador consulta a API do IBGE diretamente (CORS habilitado) e mantém tudo o mais local. O preço dessa escolha é depender da disponibilidade e dos limites da API pública — mitigado com retry, lotes e modelos globais offline.

**Por que SPA estática e não SSR:** não há SEO de conteúdo dinâmico nem personalização; o app é uma ferramenta. Um bundle estático é cacheável por service worker, funciona offline e dispensa infraestrutura.

## 2. Mapa de módulos

A separação central é entre **cálculo puro** (`src/lib`, testável sem DOM) e **UI** (`src/components`). Componentes orquestram estado; `lib` não importa React.

```mermaid
flowchart TB
  subgraph UI["src/components + App.tsx"]
    Batch[BatchUpload]
    Single[SinglePointForm]
    Conv[ConversionsPanel]
    Map[MapPreview]
    Res[ResultsView]
    Report[ReportButton]
  end
  subgraph Hooks["src/hooks"]
    Hist[useHistory]
    Theme[useTheme]
  end
  subgraph Lib["src/lib - puro e testável"]
    Geo[geodesy · itrf · gridGround]
    Geoid[hgeoModel · geoidModels · egm2008 · api]
    IO[pasteParser · geoImport · export · report · project]
    Svc[openServices · geocoding · rbmc]
    Flow[batchResults · reprocess · validation]
  end
  Batch --> Geoid
  Batch --> IO
  Batch --> Svc
  Batch --> Flow
  Single --> Geo
  Single --> Geoid
  Conv --> Geo
  Conv --> Geoid
  Map --> Geo
  Map --> Svc
  Res --> IO
  Res --> Flow
  Report --> IO
  App --> Hist
  App --> Theme
```

| Grupo   | Módulos principais                                                             | Responsabilidade                                                                 |
| ------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `lib`   | `geodesy`, `itrf`, `gridGround`                                                | Projeções UTM/LTM/ECEF, datums, Vincenty, fator k grade↔terreno, ITRF com época  |
| `lib`   | `api`, `hgeoModel`, `geoidModels`, `hgeohnor2025Grid`, `localBatch`, `egm2008` | Contrato hgeoHNOR, parsing de `modelo`, grade HG25 offline, EGM96/EGM2008 locais |
| `lib`   | `pasteParser`, `geoImport`, `export`, `report`, `project`                      | Entrada (texto/arquivo) e saída (CSV/KML/DXF/PDF/projeto)                        |
| `lib`   | `openServices`, `geocoding`, `rbmc`                                            | Serviços abertos: DEM, endereço e estações RBMC                                  |
| `lib`   | `batchResults`, `reprocess`, `validation`                                      | Classificação de respostas, reprocessamento e limites de coordenada              |
| `hooks` | `useHistory`, `useTheme`                                                       | Persistência local (histórico de pontos e preferência de tema)                   |
| `ui`    | `BatchUpload`, `SinglePointForm`, `ConversionsPanel`, `MapPreview`, …          | Estado de tela, formulários, mapa e visualizações                                |

Regra prática: se a mudança é math ou parsing, o teste fica em `src/lib/__tests__` com Vitest em ambiente `node`; se é interação, o teste é E2E em `tests/e2e`.

### 2.1 Fluxo de uma conversão em lote

1. O usuário escolhe um arquivo ou cola texto. Cada entrada é normalizada para `Record<string, string>[]` — o mesmo formato do CSV — por `pasteParser`, `geoImport` (GeoJSON/KML/XLSX) ou `shpjs` (shapefile com reprojeção pelo `.prj`).
2. O mapeamento de colunas escolhe latitude, longitude e `h`. Se não houver coluna `h`, o usuário pode pedir preenchimento pelo DEM aberto (`fetchTerrainElevationBatch`, 100 coordenadas por chamada, pausa de 400 ms).
3. `validation.ts` recusa coordenadas fora do bbox de sanidade. Isso é só um filtro grosseiro: **não** decide cobertura do modelo.
4. `BatchUpload` divide os pontos válidos em blocos de 100, chama `getPontosBatch` e pausa 750 ms entre blocos. Retry, timeout e subdivisão por URL acontecem dentro de `api.ts`.
5. `batchResults.applyBatchResponse` classifica cada resposta em `ok`, `fora_grid` ou falha, preservando a posição. `H = h − ζ` é calculado e o resultado ganha `modelo_versao`, `datum_vertical`, `consultado_em`, `geoid_fonte` e `grade_versao`; quando o bloco caiu para a grade no modo Automático, também `geoid_fallback`.
6. O array final alimenta `ResultsView`, `MapPreview` e os gráficos; o histórico do ponto único é persistido em `localStorage` (`geoalt_history`).
7. Exportações são geradas no cliente: CSV, KML, DXF em UTM e PDF programático. O projeto `.geoalt.json` guarda os resultados e a proveniência.

### 2.2 Estado e navegação

Não há biblioteca de estado global: `App.tsx` mantém os resultados e a aba ativa; o resto é estado local de componente. O histórico e o tema usam `localStorage` (`geoalt_history`, `geoalt_theme`). A navegação é por hash (`#/mapa`, `#/lote`, `#/conversoes`, `#/entenda`), o que mantém o site compatível com hospedagem estática e preserva os hashes de compartilhamento `#p=`/`#pg=`.

## 3. O modelo geoidal

### 3.1 A equação e o referencial

A conversão é sempre:

```
H = h − ζ
```

- `h` é a altitude geométrica (elipsoidal) medida pelo GNSS.
- `ζ` é a anomalia de altura do quase-geoide. O app a exibe como **N** por familiaridade de campo; na API ela chega no campo `fator_conversao`.
- `H` é a **altitude normal**, não ortométrica. No Brasil ela é referida à **REALT-2018**.

O modelo hgeoHNOR2025 (IBGE, divulgação 30/11/2026) usa `SAM_QGEOID2023` com correções por colocação por mínimos quadrados, grades de 5′ `IMBI5` (Imbituba) e 2′ `SANT2` (Santana/AP), interpolação spline bicúbica sobre pontos centrais e entrada em SIRGAS2000. A realização vertical é **DVB-I** (Imbituba) ou **DVB-S** (Santana), decidida ponto a ponto.

### 3.2 DVB-I/DVB-S derivam do campo `modelo`

O app **nunca** infere a realização por UF, latitude ou caixa envolvente. `parseHgeoModel` interpreta o campo `modelo` devolvido pela API:

- `hgeoHNOR2025_IMBITUBA` → versão `2025`, realização Imbituba, `DVB-I`.
- `hgeoHNOR2025_SANTANA` → versão `2025`, realização Santana, `DVB-S`.
- `hgeoHNOR_IMBITUBA` (sem ano) → legado, sem versão.
- `MAPGEO2015_OESTE` → legado, com `DVB-I` por presunção documentada.
- vazio ou desconhecido → legado sem DVB.

Por que isso importa: a realização Santana é restrita ao polígono do Amapá, mas **latitude não decide nada**. Boa Vista (RR, latitude positiva) retorna `IMBITUBA`; Belém (PA) também. Há testes E2E justamente para provar que o app não inventa uma regra geográfica.

### 3.3 `fora_grid` é cobertura, não erro

Quando um ponto está no bbox do app mas não tem cobertura na grade, a API devolve `fora_grid` em `modelo`, `fator_conversao` e `incerteza`. O app trata isso como **cobertura ausente** e exibe aviso — nunca estima um valor.

O bbox de validação em `src/lib/validation.ts` (latitude −34…+6, longitude −74…−32) serve apenas para recusar coordenadas absurdas. Ele **não** é a cobertura do modelo: Fernando de Noronha está dentro do bbox e retorna `fora_grid`. Por isso a mensagem diz "dentro do bbox, mas fora da grade", e não "fora do Brasil".

Consequência de projeto: `fora_grid` não é "legado reprocessável". Reprocessar um ponto sem cobertura devolveria o mesmo `fora_grid` para sempre, então ele fica fora do banner de modelo anterior.

### 3.4 Por que consultar a API em vez de embarcar a grade

Consultar o IBGE mantém uma única fonte de verdade: o modelo oficial, atualizado pelo próprio IBGE, sem risco de o app divergir por uma cópia desatualizada. Também evita distribuir uma grade binária de vários megabytes no install.

A alternativa offline saiu do papel na v1.3.0: a grade publicada é uma cópia datada das malhas oficiais, validada contra a API no gate de paridade (seção 3.5 e [ADR 0003](adr/0003-hgeohnor2025-offline.md)). A API continua sendo o padrão e a fonte oficial; a cópia local existe para operar sem rede e nunca substitui um `fora_grid` por valor inventado.

### 3.5 Modelo geoidal offline

O Brasil agora é publicado em **GEO1** (`geoid/br-hgeohnor2025-v1.geo1`, 1.349.240 B), com as malhas IMBI5 (5′) e SANT2 (2′), ζ float32, σ uint8 e bitmap de cobertura. O `HG25` legado (`hgeohnor2025-v1.bin`, 1.349.568 B) continua legível por **uma release** como ponte para cache antigo; será removido na próxima release. É uma cópia datada do modelo `HGEOHNOR`, não um modelo novo: `H = h − ζ` e a altitude normal REALT-2018 continuam iguais.

A fonte é escolhida em `GeoidSource` (`src/lib/geoidModels.ts`) e persistida em `geoalt.geoidSource`:

- `auto` (padrão) — consulta a API e só usa a grade em falha de transporte/timeout, 429 ou 5xx. Erros de negócio (400/404) e `fora_grid` propagam, porque cobertura é resposta, não falha de rede.
- `api` — sempre API; qualquer falha vira erro.
- `local` — sempre a grade GEO1 publicada, sem rede; fora da máscara vira `fora_grid`.

No lote, `auto` segue a mesma política **por bloco**: a API primeiro e, em falha de transporte/timeout/429/5xx, a grade GEO1 (`localBatch.ts`) no lugar do bloco; o resumo final destaca quantos pontos vieram do fallback. `api` mantém a falha visível e `local` processa sem rede. Os contadores de `fora_grid` e falha continuam distintos.

Cada resultado carrega `geoid_fonte` (`api` ou `grade-local`) e `grade_versao` (`2025-v1`), exibidos no chip **API** ou **Grade local**. O chip informa a origem do ζ, não a qualidade do resultado. Em `auto`, quando a API falha e o resultado sai da grade, `UndulationResult.fallback` é `true` e a UI mostra um aviso persistente (`role="status"`) — escolher **Grade local** explicitamente mantém `fallback` falso e nenhum aviso. No lote, esse fallback é gravado por ponto como `geoid_fallback: true` (CSV e projeto) para não se perder na exportação.

Regra de borda: a máscara é asserção de cobertura. Fora dela o app devolve `fora_grid` e não interpola; a borda pode diferir da API em ~½ célula porque a máscara veio de sondagem, não do polígono publicado. No GEO1 o polígono Santana vem da string table (`poligono-santana=…`) e é aplicado antes de aceitar a grade SANT: o halo do retângulo devolve `null`, como no HG25. Detalhes e números do gate estão no [ADR 0003](adr/0003-hgeohnor2025-offline.md).

### 3.6 Mudança de modelo 2020 → 2025

Na maior parte do Brasil a diferença para o modelo anterior é inferior a 12 cm; na Amazônia pode chegar a aproximadamente 60 cm. A grade extra do oeste do AC/AM foi removida porque a grade de 2025 já cobre a região. Resultados antigos são marcados como **legado** e podem ser reprocessados; `H` copiado de exemplos antigos deve ser recalculado antes de uso em projeto.

### 3.7 Classificação de um ponto

| Situação                 | Sinal no resultado                              | O que o app faz                                      |
| ------------------------ | ----------------------------------------------- | ---------------------------------------------------- |
| Coberto, modelo atual    | `modelo = hgeoHNOR2025_*`, ζ numérico           | Calcula `H` e mostra proveniência                    |
| Coberto, modelo anterior | `modelo` sem o ano atual (`hgeoHNOR_IMBITUBA`)  | Marca como legado e oferece reprocessar              |
| Fora da grade            | `modelo = fora_grid`, ζ e incerteza `fora_grid` | Avisa cobertura ausente; não estima nem reprocessa   |
| Falha de rede/HTTP       | Nenhuma resposta para o bloco                   | Registra falha por ponto; não confunde com cobertura |
| Coordenada inválida      | Fora do bbox de sanidade                        | Recusa antes de consultar a API                      |

Essa distinção é o que impede três erros clássicos: prometer cobertura onde não há, transformar indisponibilidade em altitude errada e "corrigir" silenciosamente um histórico legado.

### 3.8 Seleção de modelo (multi-modelo)

`src/lib/geoidSelection.ts` é puro: recebe a coordenada, a disponibilidade de cada modelo e um callback `coverage(modelId, lat, lon)`. Só o callback decide cobertura; ele devolve `in`, `out` ou `unknown`. O registry (`src/lib/geoidRegistry.ts`) deriva identidade, estágio e licença de `geoidCatalog.ts` e acrescenta apenas o manifesto publicado (bytes e `license.id`). Modelo sem manifesto é tolerado como `downloaded: false` — nunca como cobertura presumida.

```mermaid
flowchart TD
  A[coordenada + availability] --> P{preferredId cobre e está baixado?}
  P -- sim --> IC[in-coverage]
  P -- fora, outro regional cobre --> SOM[suggest-other-model]
  P -- unknown --> SD[suggest-download]
  P -- sem preferência --> R{modelo regional cobre?}
  R -- baixado --> IC
  R -- não baixado --> SD
  R -- só o global cobre --> GF[global-fallback]
  R -- unknown --> SD
  R -- nada cobre --> OC[out-of-coverage]
  A --> NM{sem modelo elegível} --> NO[no-model]
```

| `SelectionReason`     | Devolve `modelId`? | Significado                                                                                         |
| --------------------- | ------------------ | --------------------------------------------------------------------------------------------------- |
| `in-coverage`         | sim                | Modelo cobre o ponto e está baixado; pode calcular                                                  |
| `suggest-download`    | sim                | Modelo cobre (ou cobertura ainda `unknown`) mas não está baixado; `alternatives` traz bytes/licença |
| `suggest-other-model` | não                | O preferido está fora; outro modelo regional cobre. A UI pergunta, não aplica sozinha               |
| `global-fallback`     | sim                | Apenas o EGM2008 (global) cobre o ponto                                                             |
| `out-of-coverage`     | não                | Nenhum modelo elegível cobre                                                                        |
| `no-model`            | não                | Não há modelo elegível (lista vazia ou só `rejected`/`watchlist`)                                   |

Regras que o resolvedor garante:

- `preferredId` só vale com `coverage === 'in'` **e** modelo baixado. Preferido fora da cobertura nunca é aplicado; vira `suggest-other-model` com as alternativas que cobrem.
- `rejected` e `watchlist` nunca são escolhidos, mesmo que o callback diga `in`.
- `coverage === 'unknown'` vira `suggest-download`, jamais `in-coverage`.
- Modelo de outro país só produz número quando está baixado **e** cobre o ponto.
- **bbox só sugere:** `bboxHint` é ecoado em `hint` (`{ modelId, source: 'bbox' }`) e não altera `modelId`. O bbox de `validation.ts` não é cobertura, como Fernando de Noronha já prova.

A UI dessa camada é o `GeoidModelPicker` (`src/components/GeoidModelPicker.tsx`), presente na altimetria e no topo do lote. Ele agrupa _Oficial do seu local (IBGE)_, _Experimentais_, _Globais_ e _Indisponíveis_; mostra altura resultante, resolução, datum, tamanho e licença. Candidato nunca recebe o rótulo "oficial": o selo textual é **Experimental — fidelidade medida, sem verificação independente** (cor e texto, nunca cor sozinha). Indisponível aparece com motivo e sem botão que falha; candidato não baixado vira `suggest-download` com o tamanho, sem download automático. Quando a dica de bbox diverge do modelo escolhido, a UI mostra a dica e **mantém** a escolha. O seletor de fonte (`GeoidSourceSelector`) e o chip de origem (`GeoidOriginBadge`) continuam independentes dessa camada.

## 4. Contrato da API hgeoHNOR

Base: `https://servicodados.ibge.gov.br/api/v1/hgeohnor`. Endpoints usados:

| Endpoint     | Uso                                          |
| ------------ | -------------------------------------------- |
| `/ponto_dec` | Ponto único em graus decimais                |
| `/ponto_gms` | Ponto único em graus/minutos/segundos        |
| `/pontos`    | Lote via `?pontos=` (JSON codificado na URL) |

Regras implementadas em `src/lib/api.ts`:

- **Lotes de 100 pontos** com **pausa de 750 ms** entre blocos (`BatchUpload` e `reprocess`). A pausa existe para não saturar a API pública; o tamanho de 100 equilibra throughput e comprimento de URL.
- **Ordem preservada**: a resposta de `/pontos` é casada posição a posição com a entrada. Item que não respeita o contrato vira `fora_grid` naquela posição, sem desalinhar o restante.
- **Subdivisão por URL**: o GET é limitado a `BATCH_URL_MAX = 6000` caracteres. Se o lote não couber, a função se subdivide recursivamente ao meio e concatena na ordem original. Só um ponto isolado cuja URL ainda estoure o limite é erro.
- **Retry**: 2 tentativas no total (1 retry), apenas em `429`, `500`, `502`, `503` e `504`. `Retry-After` (segundos ou data) tem precedência, limitado a 30 s; senão backoff de 1 s e 3 s com jitter de até 20%.
- **Timeout por tentativa**: 15 s. Estourar conta como falha transitória e é retentado; abort do chamador sempre vence e é abortável até durante o backoff.
- **`consultado_em`**: ISO 8601 gravado pelo app no momento em que a resposta é aplicada ao resultado, para proveniência.

Falha de rede em um bloco não contamina cobertura: os pontos daquele bloco contam como falha, não como `fora_grid`. O relatório de falhas exportável preserva o motivo por ponto.

## 5. Proveniência

Cada resultado carrega `modelo`, `modelo_versao`, `datum_vertical`, `consultado_em`, `geoid_fonte`, `grade_versao` e, quando aplicável, `geoid_fallback`. A proveniência do modelo é derivada exclusivamente de `modelo`; a origem do ζ vem do caminho que o produziu (`api` ou `grade-local`) e nunca de UF, bbox ou latitude.

- **CSV é append-only, com dois formatos**: `src/lib/export.ts` decide o cabeçalho conforme o conjunto tenha `h` em algum ponto:
  - **com `h`** (lote completo): `lat,lon,h,N,H,modelo,datum_vertical,geoid_fonte,grade_versao,geoid_fallback`, onde `N` é a ondulação (`fator_conversao`) e `H` é a altitude normal;
  - **sem `h`** (só conversão de ondulação): `lat,lon,fator_conversao,modelo,datum_vertical,geoid_fonte,grade_versao,geoid_fallback`.
    CSVs antigos (`lat,lon,h,N,H` e `lat,lon,fator_conversao`) continuam legíveis; as colunas novas são opcionais na leitura. `geoid_fallback` grava `true` somente no ponto que caiu para a grade local no modo Automático.
- **Projeto `.geoalt.json` v2** acrescenta `geoid: { modelo, versao, fonte?, gradeVersao?, fallback? }`. `fonte` agrega **todos** os resultados com proveniência (`api`, `grade-local` ou `mixed`); `gradeVersao` só é gravada quando todos concordam e `fallback` fica `true` se algum ponto foi fallback. Projetos v1 abrem normalmente e migram para v2 ao salvar.
- **Reprocessar** reconsulta apenas pontos legados reconsultáveis (fora do modelo atual e não `fora_grid`), preserva `h`, `h_estimada` e `address`, recalcula `H` com o novo ζ e confere a coordenada devolvida contra a enviada. O processamento é parcial por bloco: falha no bloco N mantém as atualizações de 1..N−1.

## 6. PWA e cache

O service worker é gerado por `vite-plugin-pwa` com `registerType: 'autoUpdate'` e `cleanupOutdatedCaches: true`.

**Precache (install):** `**/*.{js,css,html,svg,woff2}` mais os assets incluídos explicitamente (favicon, ícones, `privacidade.html`, CSV de exemplo) e a grade GEO1 `geoid/br-hgeohnor2025-v1.geo1` (~1,29 MiB). O `.bin` HG25 antigo **não** entra no precache (é alcançado só pela rota CacheFirst como ponte). É o que garante abrir o app sem rede depois da primeira visita; com a grade, o precache total fica em ~5,56 MiB.

**Fora do precache:** `xlsx-*.js` e `jspdf-*.js` ficam em `globIgnores`. Juntos somam cerca de 1,24 MB e não fazem parte do uso central (conversão e mapa offline); tirá-los do install economiza esse download para todo visitante. Até o primeiro uso, exportar offline falha; depois, os chunks entram no cache `export-chunks` (CacheFirst, 1 ano, 8 entradas).

**Rotas de runtime:**

| Padrão                             | Estratégia | Motivo                                                         |
| ---------------------------------- | ---------- | -------------------------------------------------------------- |
| `xlsx` / `jspdf` / `report` chunks | CacheFirst | Exportação pós-primeiro-uso continua offline                   |
| `egm96-universal*.js`              | CacheFirst | Fallback: o chunk já entra no precache, a rota cobre o limite  |
| `geoid/egm2008-10.bin`             | CacheFirst | Grade de ~4,7 MB baixada sob demanda e mantida por 1 ano       |
| `geoid/br-hgeohnor2025-v*.geo1`    | CacheFirst | Rede de segurança da grade GEO1 já precacheada; versão no nome |
| `geoid/hgeohnor2025-v*.bin`        | CacheFirst | Ponte HG25 por uma release (não precacheada)                   |
| `api.open-meteo.com/v1/elevation`  | CacheFirst | Evita repetir DEM em recálculos; 30 dias, 60 entradas          |

**`maximumFileSizeToCacheInBytes: 4 MiB`:** o chunk do EGM96 (grade global da NGA) tem cerca de 2,7 MB e passaria do limite padrão de 2 MiB do Workbox. Quatro megabytes dão folga sem esconder um chunk inesperadamente grande.

**Por que `xlsx`/`jspdf` fora do install:** o PWA deve abrir rápido e caber no uso de campo, onde exportar planilha/PDF não é a tarefa principal. A rede de segurança é a rota `export-chunks`: quem exporta uma vez passa a ter o chunk cacheado.

## 7. Orçamento de bundle e invariantes offline

`scripts/check-bundle.mjs` roda sobre o `dist/` fresco e falha o build/release quando:

- o entry `index-<hash>.js` passa de **2,5 MB**;
- o chunk `egm96-universal.esm-<hash>.js` passa de **3,2 MB**;
- o total de JS em `dist/assets` passa de **7,5 MB**;
- falta um chunk esperado (`egm96`, `xlsx`, `jspdf`, `report`, `preload-helper`).

Além do tamanho, o script protege invariantes que quebram o app aberto sem rede:

- `index.html` não pode fazer `modulepreload` de `jspdf`, `xlsx` ou `report` (chunks fora do precache);
- o entry não pode importar esses chunks estaticamente (têm de ser `import()` dinâmico);
- todo import estático do entry precisa estar no precache de `dist/sw.js`;
- `sw.js` precisa precachear entry, `egm96`, `preload-helper`, `report` e `index.html`;
- `sw.js` **não** pode precachear `jspdf`/`xlsx` (seria efeito colateral de mexer no `globIgnores`);
- `geoid/br-hgeohnor2025-v1.geo1` precisa existir em `dist/`, bater `bytes`/`sha256`/`binaryId` com o manifesto, ficar abaixo de 2 MiB e estar no precache de `sw.js`, com a rota `hgeohnor2025-grid` registrada;
- o `.bin` HG25 antigo (`hgeohnor2025-v1.bin`) **não** pode voltar ao precache.

O grupo `preload-helper` em `vite.config.ts` existe por causa dessa última classe de falha: o helper de preload é dependência do caminho dinâmico do PDF. Sem um grupo declarado antes de `jspdf`, o `includeDependenciesRecursively` o arrastava para dentro do chunk de PDF; o entry passava a importá-lo estaticamente, `index.html` ganhava `modulepreload` do jspdf e, como o jspdf está em `globIgnores`, o app não abria offline. O grupo mantém o helper num chunk pequeno e precacheado.

### 7.1 Artefatos de build

| Artefato                        | Papel                                                                       |
| ------------------------------- | --------------------------------------------------------------------------- |
| `index.html`                    | Shell da SPA; precacheado, com `modulepreload` apenas do entry              |
| `assets/index-*.js`             | Entry; limite de 2,5 MB                                                     |
| `assets/preload-helper-*`       | Helper de preload; precisa ficar fora do chunk de PDF                       |
| `assets/egm96-universal*`       | Grade global EGM96; precacheada, limite de 3,2 MB                           |
| `assets/xlsx-*`, `jspdf-*`      | Exportação sob demanda; fora do precache                                    |
| `assets/report-*`               | Relatório PDF; precacheado (é pequeno e o export depende dele)              |
| `sw.js`, `registerSW.js`        | Service worker gerado pelo Workbox e registro                               |
| `manifest.webmanifest`          | Manifesto PWA                                                               |
| `version.json`                  | `{ version, commit?, builtAt }` emitido após o build; não entra no precache |
| `novidades.html`                | Página pública gerada do `CHANGELOG.md`; servida, fora do precache          |
| `geoid/egm2008-10.bin`          | Grade EGM2008 copiada de `public/`; baixada sob demanda                     |
| `geoid/br-hgeohnor2025-v1.geo1` | Grade GEO1 (hgeoHNOR2025); precacheada, com sha256 do manifesto             |
| `geoid/hgeohnor2025-v1.bin`     | Ponte HG25 por uma release; fora do precache, sha256 no manifesto           |

`version.json` é escrito pelo plugin `versionManifest` no `closeBundle`, depois do build e do PWA. Por não ser asset do bundle, não entra no precache nem no orçamento — é intencional: sua leitura precisa refletir o deploy, não um cache antigo.

`novidades.html` é gerado por `scripts/build-changelog-page.mjs` no `closeBundle`: o Markdown do CHANGELOG é escapado e convertido em HTML estático, com a versão atual no rodapé. O `globIgnores` do Workbox mantém a página fora do precache de propósito (servida sob demanda).

## 8. Privacidade: o que sai do navegador

Não há backend próprio, conta, analytics ou banco de dados. Histórico e tema ficam em `localStorage` do usuário; projetos e exportações são arquivos locais.

O que sai do navegador e para onde:

| Dado enviado                  | Destino                           | Por quê                                |
| ----------------------------- | --------------------------------- | -------------------------------------- |
| Coordenadas (lat/lon)         | API hgeoHNOR do IBGE              | Obter ζ, incerteza e realização        |
| Coordenadas (lat/lon)         | Open-Meteo                        | Estimar `h` pelo Copernicus DEM GLO-90 |
| Texto de busca ou coordenadas | Nominatim (OpenStreetMap)         | Geocodificação direta/reversa          |
| Requisições de tiles          | OSM, ArcGIS, OpenTopoMap          | Desenhar o mapa base                   |
| Consultas de malhas/RBMC      | `servicodados`/`geoservicos` IBGE | Contorno e estações de referência      |

Não há retenção do lado do app: os serviços acima recebem a consulta, mas o projeto não mantém cópia. A política publicada está em [`privacidade.html`](../public/privacidade.html).
