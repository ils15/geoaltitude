# Registro de execução — 2026-10-30

> Sessão "Execute o roadmap": execução das fases 1 a 5 do [`ROADMAP.md`](../../ROADMAP.md) na ordem acordada, do commit mais antigo ao mais recente. Preservado como evidência histórica; a ordem vigente está no roadmap.

- F1.1 + F1.2 — CI unificado + 3 E2E Playwright — commits `94d72da`, `9b53ff8`
- F1.3 + F1.4 + F1.5 — ESLint/Prettier + `strict` + zero `any` — commit `99763f8` (CI passou de ponta a ponta)
- F2.1 — modo colar — commits `560c43a`, `dc30f6b` (testes pegaram 2 bugs de vírgula pt-BR)
- F2.2 + F2.3 — XLSX/GeoJSON/KML — commit `45e4019`
- F2.4 + F2.5 — DEM em lote + falhas/cancelamento — commit `d0c6215`
- F3.1 — fator k + Vincenty — commit `d96fae9`
- F3.2 — LTM — commit `2106af1`
- F3.3 — Córrego Alegre (EPSG:6193) — commit `f7cbb1f`
- F3.4 — perfil do terreno por linha — commit `09d24a0`
- F3.5 — DXF enriquecido — commits `716250d`, `e46a929` (correção pós-push: campo inexistente)
- F4.1 + F4.2 + F4.3 — PWA + PDF + projeto — commit `07e86fe`
- F5.3 — reprojeção de shapefile (shpjs já faz via `.prj`) — commit `785eca6`
- (2ª rodada, 2026-10-30) quick wins: badge CI + nota PWA + deep-links F4.4 — commit `d01270e` (parte)
- F5.1 — EGM2008 offline (grade NGA 10′ própria) — commit posterior a `28cd248`
- F5.4 — ITRF com época (14 parâmetros EPSG) — commit posterior a `28cd248`
- F5.2 (histórico) — `geoftp` indisponível em 2026-10 para obter a grade MAPGEO2015 isolada; **resolvido** pela migração ao hgeoHNOR2025 via API (2026-12-02). A grade offline continua como F5.2 no roadmap, agora com gate de paridade de 2 cm.

## Linha de base pós-execução

602 testes unitários + 3 E2E · CI unificado (`verify → build → deploy`) · ESLint tipo-checado com zero erros · `strict: true` · zero `any` estrutural · PWA instalável · deploy contínuo em `https://ils15.github.io/geoaltitude/`.
