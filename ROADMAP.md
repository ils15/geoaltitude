# GeoAlt — Roadmap de Evolução

Plano de trabalho do produto, com as fases concluídas colapsadas e o backlog visível. O registro commit a commit de 2026-10 está em [`docs/historico/EXECUCAO-2026-10.md`](docs/historico/EXECUCAO-2026-10.md); o que mudou em cada versão está no [`CHANGELOG.md`](CHANGELOG.md).

## Visão das fases

| Fase | Tema                                   | Status                                                                            |
| ---- | -------------------------------------- | --------------------------------------------------------------------------------- |
| 1    | Rede de segurança (CI + E2E + higiene) | Concluída · 2026-10-30 — CI unificado, 3 E2E, ESLint/Prettier, `strict`, zero any |
| 2    | Entrada de dados sem atrito            | Concluída · 2026-10-30 — colar, XLSX, GeoJSON/KML, DEM em lote, falhas/cancelar   |
| 3    | Ferramentas do topógrafo               | Concluída · 2026-10-30 — fator k + Vincenty, LTM, Córrego Alegre, perfil, DXF     |
| 4    | Produto em campo                       | Concluída · 2026-10-30 — PWA offline, PDF programático, projeto/sessão            |
| 5    | Geodésia profunda                      | Concluída · 2026-12-03 — F5.1–F5.4, grade HG25 offline com paridade 0,5 mm        |

**Estado em 2026-12-03:** v1.2.0 com hgeoHNOR2025, proveniência por ponto e reprocessamento; a grade offline HG25 (F5.2) está pronta e entra na 1.4.0. A higiene de 2026 (Vite 8, gates de bundle/versão/docs) está registrada no CHANGELOG.

## F5.2 — grade hgeoHNOR2025 offline (concluída em 2026-12-03)

Objetivo cumprido: calcular `ζ` do modelo oficial **sem rede**, com paridade verificável contra a API do IBGE.

- [x] Grades oficiais de 5′ (Imbituba) e 2′ (Santana), máscara sondada e polígono `polig_hgeoHNOR_SANTANA` convertidos para o binário HG25 (1.349.568 B, sha256 reprodutível).
- [x] Interpolação por spline cúbica global not-a-knot sobre pontos centrais, entrada em SIRGAS2000 e precedência da máscara Santana sobre a Imbituba.
- [x] **Gate de paridade:** amostrados 127/127 (96 com valor, 31 `fora_grid`); `max |Δ| = 0,5 mm` e `P95 = 0,5 mm`, cobertura 100%, σ com pior desvio de 1,7 cm — bem abaixo de `max |Δ| ≤ 2 cm` e `P95 ≤ 1 cm`.
- [x] `fora_grid` preservado como cobertura: o modo offline não estima fora da máscara.
- [x] Seletor de fonte, chip de origem e lote offline; ADR 0003 e docs publicados.

**O que fica para depois:** outros geoides oficiais só entram com o mesmo gate de paridade e sondagem datada; não há data nem compromisso. O backlog de deep-links, tiles escuros, regressão visual e acessibilidade continua na lista abaixo.

**Por que valeu:** era a última dependência de rede do cálculo principal. O gate de 2 cm existe porque um offline "quase igual" é pior que um aviso honesto de indisponibilidade.

## Concluído em detalhe

### Fase 5 — Geodésia profunda (concluída)

- **F5.1 — EGM2008:** grade NGA 10′ reamostrada em binário próprio, carregada sob demanda (~4,7 MB), avaliada no navegador e cacheada pelo service worker.
- **F5.3 — Shapefile com reprojeção:** `shpjs` reprojeta para WGS84 usando o `.prj` do ZIP; a UI informa o comportamento.
- **F5.4 — SIRGAS/ITRF com época:** Helmert de 14 parâmetros ITRF2000 ↔ ITRF2014 (parâmetros EPSG do `proj.db`, convenção position vector), validado contra o pipeline oficial do PROJ em três épocas; painel Datum com época editável.
- **F5.2 — hgeoHNOR2025 offline (2026-12-03):** grade HG25 (IMBI5 + SANT2, máscara sondada e polígono Santana), paridade `max |Δ| = 0,5 mm` e `P95 = 0,5 mm` contra a API; a API continua sendo o caminho oficial e padrão.

### Fases 1 a 4

- **Fase 1:** workflow único `ci.yml` com `verify → build → deploy`, 3 E2E Playwright com mocks determinísticos, ESLint 9 flat config tipo-checado, Prettier e `strict: true` sem `any` estrutural. **Estado à época (2026-10-30):** hoje são 7 E2E e ESLint 10 — o número de testes e a versão do linter evoluíram desde então.
- **Fase 2:** modo colar (decimais/GMS, vírgula pt-BR), importação XLSX/GeoJSON/KML, DEM em lote (Copernicus GLO-90 via Open-Meteo) e relatório de falhas com cancelamento.
- **Fase 3:** distância grade↔terreno (fator k), Vincenty, LTM, Córrego Alegre (EPSG:6193), perfil do terreno por linha e DXF com rótulos/rota.
- **Fase 4:** PWA instalável e offline, relatório PDF programático (jsPDF puro, sem `html2canvas`) e projeto `.geoalt.json` + sessão por URL (`#p=`/`#pg=`). Deep-links completos por aba (F4.4) ficaram no backlog.

## Backlog (sem data)

- Router/deep-links completos com estado na URL (F4.4);
- Tiles escuros (CartoDB Dark Matter) como camada opcional;
- Regressão visual (screenshot diff) das visualizações;
- Auditoria de acessibilidade com foco em teclado no mapa;
- i18n (en/es) se o público ampliar;
- Página "sobre os dados" com atribuições completas IBGE/OSM/Copernicus/NGA.
