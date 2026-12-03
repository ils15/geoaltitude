# OpenGeoaltitude

Converte altitude geométrica (GNSS) em altitude normal com o modelo geoidal oficial do IBGE — para topógrafos e engenheiros que precisam fechar nivelamento em campo e em escritório.

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)
[![Demo](https://img.shields.io/badge/demo-ao%20vivo-2ea44f)](https://ils15.github.io/geoaltitude/)
[![Stack](https://img.shields.io/badge/stack-React%2019%20%2B%20TypeScript%20%2B%20Vite-3178c6)](package.json)
[![Geoides](https://img.shields.io/badge/geoides-hgeoHNOR2025%20%C2%B7%20EGM96%20%C2%B7%20EGM2008-green)](https://servicodados.ibge.gov.br/api/docs)

## Demo

<https://ils15.github.io/geoaltitude/> — na aba de lote, clique em _Usar dados de exemplo_ (13 pontos pelo Brasil) e depois em _Processar Agora_.

Arquivo de exemplo: [`public/exemplos/geoalt_demo.csv`](public/exemplos/geoalt_demo.csv).

## O que é

Receptor GNSS entrega altitude elipsoidal (h); projeto, cadastro e obra exigem altitude normal (H), referida à REALT-2018. A ponte é a anomalia de altura do quase-geoide (ζ, exibida como N) pela relação `H = h − ζ`. No Brasil, quem define ζ é o hgeoHNOR2025 do IBGE, em vigor desde 30/11/2026.

O app processa lotes (CSV, XLSX, GeoJSON, KML, shapefile), consulta o modelo oficial pela API pública do IBGE e mostra mapa, perfil altimétrico e discrepância. Fora do modelo do IBGE, escolha **EGM96** ou **EGM2008** como modelo geoidal e o ζ é avaliado localmente no navegador — o EGM2008 baixa a grade no primeiro uso e só depois funciona offline pelo cache do service worker; não há troca automática de modelo. Na conversão de ponto único, há uma comparação **opcional** com o EGM96 (checkbox), exibida ao lado do modelo escolhido. Conversões UTM, LTM, ECEF, datum e ITRF funcionam sempre offline.

O modelo oficial também tem **modo offline**: a grade **HG25** (hgeoHNOR2025) roda no navegador com paridade medida de 0,5 mm contra a API e +1,3 MB no install.

## Desenvolvimento

Requisito: Node.js `>= 22.12`. Não há chave de API nem backend: o processamento é client-side e a consulta ao IBGE é pública.

```bash
npm ci                 # instala exatamente a partir do package-lock.json
npm run dev            # Vite em http://localhost:3000
npm run verify         # typecheck + lint + format + testes + links dos docs
npm test               # testes unitários (Vitest)
npm run e2e            # Playwright (fluxo demo e conversões)
npm run build          # build de produção em dist/
npm run release:check  # gate completo: versão + verify + e2e + build + orçamento
```

## Scripts

| Script                  | O que faz                                                      | Quando usar           |
| ----------------------- | -------------------------------------------------------------- | --------------------- |
| `npm run dev`           | Servidor Vite com HMR na porta 3000                            | Desenvolvimento       |
| `npm run typecheck`     | `tsc --noEmit` com `strict`                                    | Antes de commitar     |
| `npm run lint`          | ESLint 10 com regras tipo-checadas                             | Antes de commitar     |
| `npm run format`        | Prettier escrevendo os arquivos                                | Formatação            |
| `npm run format:check`  | Prettier em modo verificação                                   | Gate local e CI       |
| `npm test`              | Vitest, uma passada                                            | Lógica alterada       |
| `npm run test:watch`    | Vitest em modo watch                                           | Ciclo TDD             |
| `npm run test:slice`    | Vitest com reporter `dot`                                      | Fatia de teste rápida |
| `npm run e2e`           | Playwright no Chromium                                         | Mudou UI ou fluxo     |
| `npm run verify`        | typecheck + lint + format:check + test + docs                  | Antes de push         |
| `npm run build`         | Build de produção                                              | Antes de release      |
| `npm run preview`       | Serve o `dist/` localmente                                     | Conferir build        |
| `npm run check:bundle`  | Orçamento de bundle + invariantes offline                      | Após o build          |
| `npm run check:version` | pkg == lock == CHANGELOG == tag                                | Antes da tag          |
| `npm run check:docs`    | Links relativos em todos os `*.md` da raiz + `docs/` recursivo | Antes de push         |
| `npm run release:check` | check:version + verify + e2e + build + check:bundle            | Antes da tag          |
| `npm run clean`         | Remove `dist/`                                                 | Build sujo            |

## Estrutura

```
src/lib/          geodésia, modelo geoidal, importação/exportação, relatório PDF
src/components/   mapa, lote, conversões, gráficos
src/hooks/        histórico e tema (localStorage)
public/geoid/     grade EGM2008 (~4,7 MB, baixada sob demanda)
scripts/          gates Node puros (bundle, versão, docs, release)
tests/e2e/        Playwright
docs/             arquitetura, release, dependências e ADRs
```

## Documentação

- [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) — como o app funciona, modelo geoidal, contrato da API, PWA e privacidade.
- [`docs/RELEASE.md`](docs/RELEASE.md) — SemVer, workflows, runbook de release e rollback.
- [`docs/DEPENDENCIAS.md`](docs/DEPENDENCIAS.md) — políticas de versão, restrições e auditoria.
- [`CHANGELOG.md`](CHANGELOG.md) — o que mudou em cada versão.
- Página **Novidades** — `dist/novidades.html`, gerada do `CHANGELOG.md` no build; não é conteúdo versionado.
- [`ROADMAP.md`](ROADMAP.md) — fases concluídas e backlog.
- [`AGENTS.md`](AGENTS.md) — convenções e roteamento de agentes.

## Dados e atribuição

Dados: IBGE — modelo hgeoHNOR2025 (grades IMBI5/SANT2), obtidos em 2026-11-30 / sondagem 2026-12-03; uso conforme a política de dados abertos do IBGE.

## Licença

Apache 2.0 — veja [`LICENSE`](LICENSE).
