# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e
versionamento [SemVer](https://semver.org/lang/pt-BR/) (`MAJOR.MINOR.PATCH`).

## [1.1.0] — 2026-12-02

Migração para o modelo geoidal oficial **hgeoHNOR2025** do IBGE (em vigor desde
30/11/2026), com correção de semântica (altitude normal), proveniência por ponto
e resiliência de lote.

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

### Corrigido

- README, aba Entenda, `metadata.json` e footer deixam de citar `hgeoHNOR2020`.
- Removida a afirmação do fallback `MAPGEO2015_OESTE` no oeste do AC/AM (hoje
  coberto pela grade 2025).
- Regex de restauração do hash `#p=` não perde mais caracteres válidos do
  payload compartilhado.

### Migração

- Resultados gerados antes desta versão são marcados como **legado** (modelo
  sem `2025`) e podem ser reprocessados com um clique; nada é apagado.
- CSVs antigos (`lat,lon,h,N,H`) continuam legíveis; as novas colunas são
  opcionais na leitura.
- Projetos `.geoalt.json` v1 abrem normalmente e migram para v2 ao salvar.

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

[1.1.0]: https://github.com/ils15/geoaltitude/releases/tag/v1.1.0
[1.0.0]: https://github.com/ils15/geoaltitude/releases/tag/v1.0.0
