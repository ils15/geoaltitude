# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e
versionamento [SemVer](https://semver.org/lang/pt-BR/) (`MAJOR.MINOR.PATCH`).

## [1.5.0] — 2026-12-03

De um modelo só para uma camada multi-modelo: a UI mostra o desfecho do resolvedor antes de qualquer
consulta e três candidatos estrangeiros entram com fidelidade medida contra a fonte oficial — fora do
precache e sem download automático.

### Adicionado

- UI multi-modelo com [`GeoidModelPicker`](src/components/GeoidModelPicker.tsx), [`GeoidModelOptionCard`](src/components/GeoidModelOptionCard.tsx) e [`GeoidModelStatus`](src/components/GeoidModelStatus.tsx): quatro grupos (oficial · experimentais · globais · indisponíveis), rótulo da altura resultante por modelo (normal REALT-2018, ortométrica NAVD88/MSL, normal NZVD2016, AHD local) e os desfechos do resolvedor anunciados em `role="status"`.
- Resolvedor de modelo com cobertura injetada e seis desfechos — `in-coverage`, `out-of-coverage`, `suggest-download`, `suggest-other-model`, `global-fallback` e `no-model` — atrás de [`src/lib/geoidModelOptions.ts`](src/lib/geoidModelOptions.ts), que não escolhe modelo sozinho.
- Três **candidatos** com fidelidade medida contra a fonte oficial, todos `fidelity-only`: EUA GEOID18 (`max 0,500 cm` · `P95 0,475 cm`), NZ NZGeoid2016 (`0,492` · `0,368`) e AU AUSGeoid2020 (`0,477` · `0,386`), em `public/geoid/candidates/`, fora do precache e sem download automático.
- Adapters de fonte com detecção exclusiva por magic/layout — `byn`, `gtx`, `isg-asc`, `ibge-asc`, `linz-sid` (**ASCII** da LINZ, não MrSID), `ngs-bin` e `ntv2` — com fixtures canário em [`scripts/geoid/__fixtures__/`](scripts/geoid/__fixtures__/).
- `check:fidelity` no `release:check`, executando os gates G1 dos três candidatos antes do build ([`scripts/release-check.mjs`](scripts/release-check.mjs)).
- Gate portátil do AU em [`src/lib/__tests__/auAusgeoid2020Fidelity.test.ts`](src/lib/__tests__/auAusgeoid2020Fidelity.test.ts), com fixture decimada, somado aos gates portáteis de US e NZ.

### Alterado

- `GeoidHeightType` ganhou `local-datum`: o AHD não é ortométrica, e chamar a separação do AUSGeoid2020 de geoide global misturaria datum regional com EGM2008/GEOID18.
- O catálogo passou de `ga-ausgeoid2020` para `au-ausgeoid2020`, com grandeza `S`, datum AHD (GDA2020), resolução embarcada 4′ e artefato de 2.053.413 B.
- Os testes portáteis dos três candidatos entram na suíte do `verify`; o gate de release passa a exigir `check:fidelity` além de `check:geoid`.
- Docs atualizados: [`docs/geoides/CANDIDATOS.md`](docs/geoides/CANDIDATOS.md), [`docs/geoides/ADAPTERS.md`](docs/geoides/ADAPTERS.md), [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) e [`docs/RELEASE.md`](docs/RELEASE.md).

### Corrigido

- Botão habilitado quando o desfecho apontava para modelo diferente do selecionado — prometia EGM2008 e consultava o IBGE.
- Selo "Experimental" ausente no bloco de desfecho.
- Atribuição CC BY não exibida no card do modelo.
- `H`, o valor de N e o chip de origem sobreviviam à troca de modelo ou de coordenada; agora a consulta anterior é invalidada e respostas atrasadas são descartadas.
- Estado morto no lote: o modelo escolhido participa do bloqueio do processar em vez de ser write-only.
- Rótulo "MSL do EGM96" aplicado a modelos que não são EGM96.

### Nota

- A Austrália exigiu **247 MB** de download e **três correções** no NTv2 (oeste-positivo, unidade `metre`, registro `END`); o Canadá permanece indisponível pelo WAF do NRCan.
- IBGE e NGA seguem `unverified` com `actionRequired`; a consulta formal ao IBGE está versionada em [`docs/geoides/CONSULTA-IBGE.md`](docs/geoides/CONSULTA-IBGE.md).

## [1.4.0] — 2026-12-03

A grade offline deixa de ser um formato de um modelo só: o `GEO1` embarca o
hgeoHNOR2025 com kernel explícito, catálogo de licença tri-valor e paridade
provada nó a nó contra a grade de origem.

### Adicionado

- Formato **`GEO1`** multi-modelo: header de 48 B, modelo de 128 B, grade de 96 B, string table e payload alinhado a 8 B, com leitor próprio em [`src/lib/geo1Grid.ts`](src/lib/geo1Grid.ts) e kernels por modelo (`SPLINE_GLOBAL`, `BICUBIC_LOCAL`, `BILINEAR`).
- Catálogo de geoides com estado de licença tri-valor (`verified` | `unverified` | `prohibited`) e `binaryId` por modelo, com gate `check:geoid` ([`scripts/geoid/check-catalog.mjs`](scripts/geoid/check-catalog.mjs)).
- Writer reprodutível do `GEO1` ([`scripts/geoid/format.mjs`](scripts/geoid/format.mjs)) com manifesto versionado.
- Gate de **paridade de cobertura** por raster ([`geo1CoverageParity.test.ts`](src/lib/__tests__/geo1CoverageParity.test.ts)): 627.264 pontos, 0 divergências.
- Validação de integridade (`bytes`/`sha256`) do `.geo1` antes do parse.

### Alterado

- O Brasil passa a usar `public/geoid/br-hgeohnor2025-v1.geo1` (1.349.240 B); o `HG25` fica como **ponte** por uma release e continua aceito por sniff de magic.
- Precache troca o `.bin` pelo `.geo1`: 19 entradas, 5,59 MiB, sem crescimento sobre o total anterior.
- Rótulo da UI passa a "grade local (hgeoHNOR2025 · GEO1)".

### Corrigido

- Cobertura alargada no halo do polígono Santana: 833/627.264 pontos devolviam ζ onde o `HG25` devolvia `null`.
- Leitor normalizava `lon0` em `orientation 0`, deslocando o último bit da spline.
- Erro primário do `.geo1` era descartado quando os dois caminhos de leitura falhavam.
- `lon0` fora de faixa não era rejeitado.
- Guard do bundle só barrava `.bin` v1.

### Nota

- Equivalência bit a bit provada: 263.088 nós (ζ/σ/máscara), 56 metadados e 127 fixtures; a paridade contra a API segue em **0,5 mm**.
- `HG25` será removido em release futura.

## [1.3.0] — 2026-12-03

Modelo oficial do IBGE passa a funcionar **sem rede**, com paridade medida e origem explícita no resultado.

### Adicionado

- Grade offline **HG25** (1.349.568 B, sha256 reprodutível): malhas IMBI5/SANT2, ζ em float32, σ em uint8, bitmap de cobertura e polígono Santana embutido.
- Seletor de fonte `auto`/`api`/`local` (persistido em `geoalt.geoidSource`) e chip **API**/**Grade local** por resultado, com resumo de origem no lote.
- Processamento de lote offline usando o mesmo `applyBatchResponse`; `fora_grid` continua ausência de cobertura, não falha.
- Proveniência `geoid_fonte`, `grade_versao` e `geoid_fallback` no CSV, no projeto `.geoalt.json` v2 e no reprocessamento; projeto misto grava `fonte: mixed` em vez de herdar a fonte do primeiro ponto.
- Rota de cache `hgeohnor2025-grid` e invariantes de precache/integridade da grade no `check:bundle`.
- [`docs/adr/0003-hgeohnor2025-offline.md`](docs/adr/0003-hgeohnor2025-offline.md) e a seção "Modelo geoidal offline" em [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md).

### Alterado

- CSV ganha três colunas append-only no fim: `geoid_fonte`, `grade_versao` e `geoid_fallback`; arquivos antigos continuam legíveis.
- Precache cresce +1,29 MiB (total ~5,56 MiB) para a grade local já estar instalada na abertura offline.

### Nota

- Paridade medida: amostrados 127/127 (96 com valor, 31 `fora_grid`), `max |Δ| = 0,5 mm`, `P95 = 0,5 mm`, cobertura 100% e σ com pior desvio de 1,7 cm.
- A borda de cobertura pode diferir da API em ~½ célula; a máscara foi sondada em 2026-12-03 e atualizá-la exige nova sondagem + `--check`.

## [1.2.0] — 2026-12-02

Endurecimento de build, CI e documentação: gates que verificam de verdade,
versão rastreável em runtime e stack atualizada sem mudança de comportamento
para o usuário.

### Adicionado

- Workflow `verify.yml` reutilizável, consumido por CI e release.
- Scripts `check:version` (pkg == lock == CHANGELOG == tag) e `release:check`.
- `version.json` emitido no build e versão visível no rodapé.
- `check:bundle` no CI, com invariantes de carregamento offline: nome estrito do
  chunk de export, proibição de `modulepreload` e de import estático desse
  chunk, validação do `sw.js` e dos imports estáticos do entry — o guard nasceu
  cobrindo esses casos.
- `check:docs` para links relativos em todos os `*.md`, como gate do `verify`.
- `.prettierignore` e script `format` (`prettier --write .`).
- Corpo da GitHub Release gerado da seção do `CHANGELOG.md` (`body_path`) somado
  às notas automáticas da tag.
- Dependabot agrupado (dev/prod minor-patch), com majors em PRs isolados; ignora
  `xlsx` (instalado de tarball do CDN da SheetJS, fora do registry npm) e
  `react-leaflet` (licença Hippocratic-2.1, pendência jurídica registrada em
  `docs/DEPENDENCIAS.md`).
- `docs/ARQUITETURA.md`, `docs/RELEASE.md`, `docs/DEPENDENCIAS.md`, 2 ADRs e
  `docs/historico/EXECUCAO-2026-10.md`.

### Alterado

- Vite 8.4.1 (Rolldown) com `codeSplitting`: o grupo `preload-helper` vem
  antes de `jspdf` para o helper não ser arrastado para o chunk de export.
- Vitest 5.1.2, `@vitejs/plugin-react` 6.3.1, Playwright 1.65.2; `clearMocks`
  explícito (`true`) para não depender do default de uma major futura.
- Tailwind 4.3.5 (exigido pelo peer do Vite 8), CSS gerado idêntico.
- `engines.node` passa a `>=22.12.0`.
- Comandos reorganizados para nomes honestos: `lint` deixou de ser `tsc --noEmit`
  e passou a ser `eslint .`; `lint:eslint` deixou de existir; `typecheck`,
  `verify`, `format:check` e `test:slice` entram com nomes próprios. É mudança
  de comando, não só de rótulo.
- Baseline de prettier em 28 arquivos, sem mudança semântica, para o
  `format:check` valer no CI sem ruído de formatação pendente.
- `.gitignore` cobre 6 artefatos novos: `playwright-report/`, `blob-report/`,
  `.vitest/`, `.vite/`, `*.tsbuildinfo` e `.eslintcache`.
- CI com permissões mínimas por job; `cancel-in-progress` só em pull request, e
  push em `main` nunca é interrompido no meio do deploy.
- PWA com `cleanupOutdatedCaches`, `xlsx`/`jspdf` fora do precache e
  `export-chunks` em CacheFirst; `report` também casa com essa rota e continua
  no precache como rede de segurança. Teto de precache 6 → 4 MiB.
- `leaflet-draw` resolvido por alias estreito no lugar do
  `shimMissingExports` global.
- `ReportButton` baixa o PDF por `await import()`, mantendo o jsPDF fora do
  boot; imports de `React` não usados removidos.
- README enxuto (80 linhas) com seção de desenvolvimento; ROADMAP de 201 para
  ~52 linhas; `APPS.md` reescrito apontando para `docs/RELEASE.md`.
- `action-gh-release` v2 → v3 (runtime Node 24).

### Corrigido

- Comentários enganosos no `vite.config.ts` (mojibake, "EGM2008 para sempre",
  "plotly").
- Rota de cache do egm96 documentada como fallback.
- `baseValue={0}` no `StatsDashboard`: o recharts 3.11 removeu `baseLine`.

### Nota

- 20 dependências diretas subiram dentro dos ranges `^` durante a regeneração
  do lockfile (react 19.3.1, recharts 3.11.3, eslint 10.16, prettier 3.10.1,
  typescript-eslint 8.74, entre outras), sem downgrades; 703 testes unitários
  e 7 e2e verdes.

## [1.1.0] — 2026-12-02

Migração para o modelo geoidal oficial **hgeoHNOR2025** do IBGE (em vigor desde
30/11/2026), com correção de semântica (altitude normal), proveniência por ponto
e resiliência de lote.

### Segurança

- `jspdf` `4.2.0` → `4.2.1`: corrige 1 advisory **critical** (HTML injection ao
  abrir janela nova) e 1 **high** (injeção de objeto PDF via cor de FreeText).
- `vite` `6.4.1` → `6.4.6`: corrige 2 advisories **high** (leitura arbitrária de
  arquivo pelo WebSocket do dev server) e 6 moderados (`server.fs.deny`,
  `launch-editor`).
- `xlsx` (SheetJS) `0.18.5` → `0.20.3`, instalado do tarball oficial em
  `cdn.sheetjs.com`: corrige 2 advisories **high** (prototype pollution e
  ReDoS). O npm não tem versão corrigida desde que o SheetJS saiu do registry.
- Removido o `define` de `process.env.GEMINI_API_KEY` no `vite.config.ts`: a
  variável não era usada no app e era injetada no bundle público em tempo de
  build.
- `.env.example` reduzido ao fato correto: app 100% estático, sem variáveis de
  ambiente.
- Removidas as dependências mortas `proj4` e `@types/proj4` (0 imports em
  `src/`).

### Adicionado

- Versão do modelo, **datum vertical** (`DVB-I`/`DVB-S`) e data de consulta
  visíveis na UI e nos relatórios, com badge de proveniência por ponto.
- Colunas `modelo` e `datum_vertical` no CSV (append-only) e `consultado_em` na
  proveniência dos resultados.
- Arquivo de projeto `.geoalt.json` **v2** — leitor v1 preservado.
- Botão **Reprocessar** para resultados legados, reconsultando a API atual.
- Aviso explícito de `fora_grid` em vez de estimar valor fora da cobertura.

### Alterado

- Modelo de 2020 → **hgeoHNOR2025**: grades 5′ `IMBI5` (Imbituba) e 2′ `SANT2`
  (Santana), spline bicúbica sobre pontos centrais; grade extra do oeste do
  AC/AM removida.
- "Altitude ortométrica" → **altitude normal** (quase-geoide / REALT-2018) em
  rótulos, relatórios e documentação — a fórmula `H = h − N` não muda.
- Datum vertical resolvido **pelo campo `modelo` de cada ponto** (DVB-I/DVB-S):
  a realização Santana (`SANT2`) é restrita ao polígono do Amapá; os demais
  pontos retornam `hgeoHNOR2025_IMBITUBA`.
- Lote passa a **100 pontos por chamada com 750 ms** entre lotes.
- Retry automático apenas em `429/500/502/503/504`, com `Retry-After` (teto de
  30 s), backoff de 1 s/3 s com jitter e timeout de 15 s por tentativa; o abort
  do usuário tem precedência.
- Subdivisão recursiva do lote quando a URL do GET passa de 6000 caracteres: o
  lote nunca vira "erro de rede" por tamanho.
- `typescript` `5.8.2` → `5.9.3`.
- Novo campo `engines.node` no `package.json`.

### Corrigido

- README, aba Entenda, `metadata.json` e footer deixam de citar `hgeoHNOR2020`.
- Removida a afirmação do fallback `MAPGEO2015_OESTE` no oeste do AC/AM (hoje
  coberto pela grade 2025).
- Regex de restauração do hash `#p=` não perde mais caracteres válidos do
  payload compartilhado.
- `test-results/` fora do controle de versão (`.gitignore`) e o artefato
  `.last-run.json` removido do índice.

### Migração

- Resultados gerados antes desta versão são marcados como **legado** (modelo
  sem `2025`) e podem ser reprocessados com um clique; nada é apagado.
- CSVs antigos (`lat,lon,h,N,H`) continuam legíveis; as novas colunas são
  opcionais na leitura.
- Projetos `.geoalt.json` v1 abrem normalmente e migram para v2 ao salvar.

### Nota

- O pacote de segurança acima embarcou no artefato **1.1.0** (commit `c25358b`),
  junto da migração geoidal; a seção 1.2.0 não repete esses itens.

## [1.0.0] — 2026-10-30

### Adicionado

- Núcleo geodésico próprio validado contra o PROJ: UTM ↔ geográficas (Krüger 6ª
  ordem), LTM (Transversa Local), ECEF, datums (SIRGAS2000, WGS84, SAD69/96,
  SAD69 clássico, Córrego Alegre EPSG:6193), GMS, unidades (m/km/ft/ftUS/mi),
  distância geodésica de Vincenty e fator k grade ↔ terreno.
- Modelos geoidais: **hgeoHNOR** (API oficial IBGE, lote ~200 pts/chamada),
  **EGM96** e **EGM2008** (NGA, avaliados localmente, offline após 1º uso).
- Altimetria h/H/N com comparação lado a lado entre modelos e incerteza.
- Processamento em lote: CSV, XLSX, GeoJSON, KML e modo colar; altitudes
  estimadas pelo DEM aberto (Copernicus GLO-90 via Open-Meteo); cancelamento e
  relatório de falhas exportável.
- Mapa interativo (Leaflet): clustering, RBMC, shapefile com reprojeção,
  desenho com medições geodésicas e perfil do terreno por linha desenhada.
- Visualizações: Perfil H com faixa de discrepância sincronizada e Discrepância N.
- Conversões offline completas no painel (Coordenadas, Altimetria, Datum,
  Medidas), incluindo ITRF2000 ↔ ITRF2014 com época (14 parâmetros).
- Exportação CSV/KML/DXF (UTM com rótulos e rota) e relatório PDF programático.
- PWA instalável e offline; tema claro/escuro/sistema; demo de 13 pontos com
  tutorial; projeto salvável `.geoalt.json` e sessão compartilhável por URL.
- CI (typecheck + 597 testes + ESLint + E2E Playwright) e deploy automático.

[1.4.0]: https://github.com/ils15/geoaltitude/releases/tag/v1.4.0
[1.3.0]: https://github.com/ils15/geoaltitude/releases/tag/v1.3.0
[1.2.0]: https://github.com/ils15/geoaltitude/releases/tag/v1.2.0
[1.1.0]: https://github.com/ils15/geoaltitude/releases/tag/v1.1.0
[1.0.0]: https://github.com/ils15/geoaltitude/releases/tag/v1.0.0
