# AGENTS.md — convenções e roteamento de agentes

## O que é o projeto

OpenGeoaltitude converte altitude geométrica (h, GNSS) em altitude **normal** (H) com o modelo geoidal oficial do IBGE
(hgeoHNOR2025 / REALT-2018), processando lotes de CSV, XLSX, GeoJSON, KML e shapefile direto no navegador.
Stack: React 19, TypeScript 5.9 `strict`, Vite 8, Tailwind 4, Leaflet, vite-plugin-pwa, Vitest, Playwright. Sem backend,
sem chave de API: a consulta ao IBGE é pública e o resto roda client-side.

## Comandos

| Comando                  | Uso                                                      |
| ------------------------ | -------------------------------------------------------- |
| `npm run dev`            | Vite com HMR em `http://localhost:3000`                  |
| `npm run verify`         | typecheck + lint + format:check + tests + docs           |
| `npm run test:slice <f>` | Vitest numa fatia (arquivo ou padrão) — use no dia a dia |
| `npm run test`           | Suíte completa: só em gate de release/CI                 |
| `npm run e2e`            | Playwright (fluxo demo, conversões, offline)             |
| `npm run build`          | Build de produção em `dist/`                             |
| `npm run release:check`  | Gate completo: versão + verify + e2e + build + bundle    |

## Roteamento

| Escopo                                                           | Agente                       |
| ---------------------------------------------------------------- | ---------------------------- |
| `src/lib/**` — geodésia, modelo geoidal, API IBGE, import/export | `@geodesia-ibge`, `@hermes`  |
| UI, PWA, service worker, precache, orçamento de bundle           | `@aphrodite`, `@pwa-offline` |
| `.github/**`, release, SemVer, tag, changelog, CI                | `@release-ci`, `@iris`       |
| docs, README, ADR                                                | `@hermes`                    |
| Revisão de mudança material (auth, dados, contrato público)      | `@themis`                    |

## Invariantes que não se negociam

- `H = h − ζ` é altitude **normal** (REALT-2018) — nunca chamar de ortométrica em UI, laudo ou CSV.
- Datum vertical (DVB-I/DVB-S) deriva só do campo `modelo` da resposta (ou da máscara sondada); nunca de UF, bbox ou latitude.
- `fora_grid` é resposta de cobertura, não erro de rede: o bbox do app não garante cobertura (Fernando de Noronha prova).
- Grade offline só entra com gate de paridade contra a API: `max |delta| ≤ 2 cm` e `P95 ≤ 1 cm`.
- Chunk lazy não pode ser importado estaticamente pelo entry nem receber `modulepreload`; validar em `dist/index.html`.
- Navegação não precacheada cai no `navigateFallback`: toda página HTML servível precisa estar no precache ou na denylist.
- e2e offline só vale contra `build` + `preview` — em `vite dev` o service worker não é registrado e o teste mente.
- Tag publicada não se move; correção vai como commit em `main` (e, se preciso, `gh release edit`).
- Changelog registra apenas fato verificável com evidência git — nunca intenção como entrega.

## Fatiamento de teste

Rode sempre a fatia do arquivo alterado (`npm run test:slice src/lib/__tests__/<arquivo>.test.ts`). A suíte completa,
`npm run e2e` e `npm run release:check` ficam reservados ao gate de release. Teste novo entra junto com a mudança de
comportamento — RED antes do edit, GREEN depois.

## Commits

- Cada commit precisa compilar e passar `npm run verify` sozinho. Ao dividir trabalho, ordene por dependência de tipo: um enum/tipo novo nasce **antes** do commit que o usa.
- Caso real (v1.5.0): `feat(geoid): UI multi-modelo` usou `heightType: 'local-datum'`, adicionado só no commit seguinte `chore(geoid): catálogo…`. Resultado: `TS2367` nos runs intermediários (`6972e7e`, `5195d73`), bisseção quebrada e `revert` do primeiro impossível sem quebrar a árvore.
- Regra prática: liste as dependências de tipo ao planejar o split e ordene por elas; se dois commits são inseparáveis, junte-os em um só em vez de publicar história quebrada.
- Nunca corrija com `force-push` em `main`: publique um commit corretivo e registre a lição.

## Discussão e decisões

Divergência de domínio (geodésia, PWA/offline, release) vai para o canal `swarm`, thread `geoaltitude-roster`, antes de
virar commit. Decisão material ou irreversível vira ADR em `docs/adr/`, numerado e com alternativa descartada.

## Skills do projeto

| Skill             | Quando usar                                                                             |
| ----------------- | --------------------------------------------------------------------------------------- |
| `pwa-development` | service worker, precache, manifest, estratégias de cache e instalabilidade (React/Vite) |

E2E continua no harness nativo (`playwright.config.ts`, `tests/e2e/`).

## Documentação

- [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) — como o app funciona, contrato da API, PWA.
- [`docs/RELEASE.md`](docs/RELEASE.md) — SemVer, workflows e runbook de release.
- [`docs/DEPENDENCIAS.md`](docs/DEPENDENCIAS.md) — políticas de versão e auditoria.
- [`docs/adr/`](docs/adr/) — decisões arquiteturais registradas.
