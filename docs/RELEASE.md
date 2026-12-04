# Release

Como uma versão sai do código e chega ao site e ao GitHub Releases, com o que é automático, o que exige decisão humana e como reverter.

## 1. Versionamento SemVer

O projeto usa [SemVer](https://semver.org/lang/pt-BR/) `MAJOR.MINOR.PATCH`, com o mesmo número em `package.json`, `package-lock.json`, topo do `CHANGELOG.md` e tag `vX.Y.Z`. O gate `check:version` falha se algum divergir.

Exemplos reais deste repositório:

| Versão  | Data       | Por que foi essa mudança                                                                                                  |
| ------- | ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| `1.0.0` | 2026-10-30 | Primeira versão pública: núcleo geodésico, modelos, lote, mapa, exportações, PWA.                                         |
| `1.1.0` | 2026-12-02 | Migração ao hgeoHNOR2025, colunas novas de proveniência e projeto `.geoalt.json` v2 — **compatível** com v1.              |
| `1.2.0` | 2026-12-02 | MINOR de stack e higiene: gates de build/CI que verificam de fato, versão rastreável em runtime, sem mudança de contrato. |

**Quando `1.1.0` foi MINOR e não MAJOR:** arquivos `.geoalt.json` v1 continuam abrindo, CSVs antigos continuam legíveis e as colunas novas são opcionais na leitura. Há mudança de comportamento (rótulos para altitude normal, modelo de 2025), mas não há quebra de formato.

**Quando seria `2.0.0`:** se o app deixasse de ler `.geoalt.json` v1 ou CSV de 5 colunas, removesse/renomeasse colunas exportadas de forma incompatível, ou mudasse a semântica do DXF de UTM a ponto de quebrar consumidores. Regra prática: **se um arquivo gerado por uma versão anterior deixa de ser utilizável, é MAJOR.**

## 2. Gatilho, workflow e jobs

```mermaid
flowchart LR
  P[push em main ou PR] --> CI[ci.yml]
  CI --> V[verify.yml - workflow_call]
  V --> B[build - npm ci, build, check:bundle]
  B -->|somente main| D[deploy Pages]
  T[tag vX.Y.Z] --> R[release.yml]
  R --> V2[verify.yml]
  V2 --> W[web - check-version, build, zip]
  W --> GH[GitHub Release + asset]
```

| Gatilho                      | Workflow                        | Jobs e o que fazem                                                                                                    |
| ---------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Push em `main`, PR ou manual | `.github/workflows/ci.yml`      | `verify` (chama `verify.yml`) → `build` (build com `--base=/geoaltitude/` + `check:bundle`) → `deploy` (só em `main`) |
| Push de tag `v*.*.*`         | `.github/workflows/release.yml` | `verify` → `web` (gate de versão, extrai a seção do CHANGELOG, build, zip, publica a GitHub Release)                  |

`verify.yml` é reutilizável (`workflow_call`) e roda exatamente a mesma verificação nos dois pipelines: `npm ci`, `npm run verify` (typecheck + lint + format:check + testes unitários + check:docs), Chromium do Playwright e `npx playwright test`. Isso evita que CI e release divirjam.

O job `deploy` tem fila própria (`concurrency: group: pages`, `cancel-in-progress: false`) para não interromper uma publicação em andamento. O upload do artefato de Pages só acontece em `main`.

### 2.1 verify.yml por dentro

O workflow reutilizável executa, nesta ordem: `npm ci`, `npm run verify` (typecheck → lint → format:check → testes unitários → check:docs), instalação do Chromium (`npx playwright install --with-deps chromium`) e `npx playwright test`. Ele não faz build nem deploy: essas responsabilidades ficam no chamador (`ci.yml` ou `release.yml`), o que evita duplicar passos e mantém a verificação idêntica nos dois caminhos.

O job `build` do CI roda `npm ci`, `npm run build -- --base=/geoaltitude/` (o subdiretório do GitHub Pages) e `npm run check:bundle`, nessa ordem — o orçamento só faz sentido sobre um `dist/` recém-gerado.

Gate de fidelidade: `check:fidelity:portable` (CI, `--portable`, compara US/NZ/AU contra a fixture commitada em `src/lib/__tests__/fixtures/`, sem cache) separa-se de `check:fidelity` (local, prefere a fonte oficial em `scripts/.cache/geoid` e só cai para a fixture quando ela não existe).

### 2.2 Arquivos que mudam numa release

| Arquivo             | Mudança                                  |
| ------------------- | ---------------------------------------- |
| `CHANGELOG.md`      | Nova seção `## [X.Y.Z] - AAAA-MM-DD`     |
| `package.json`      | Campo `version`                          |
| `package-lock.json` | `version` e `packages[""].version`       |
| Tag Git             | `vX.Y.Z` anotada, criada pelo mantenedor |

Nenhum arquivo de código precisa mudar para uma release; se precisar, ele entra no commit normal antes do bump, com seus próprios testes.

### 2.3 Permissões e concorrência

Os workflows começam com `permissions: contents: read`. Só o job que publica eleva o que precisa: `deploy` recebe `pages: write` e `id-token: write`; o job `web` do release recebe `contents: write` para criar a Release. O CI cancela execuções antigas de PR (`cancel-in-progress` só em `pull_request`), mas nunca interrompe um push em `main` no meio do deploy.

## 3. O que é automático e o que é humano

| Etapa                                               | Automático | Humano |
| --------------------------------------------------- | ---------- | ------ |
| Typecheck, lint, format, links de docs, testes, E2E | sim        | —      |
| Orçamento de bundle e invariantes offline           | sim        | —      |
| Build com base `/geoaltitude/`                      | sim        | —      |
| Deploy no GitHub Pages                              | sim        | —      |
| Gate de versão (pkg == lock == CHANGELOG == tag)    | sim        | —      |
| Zip self-host e GitHub Release                      | sim        | —      |
| Curadoria do `CHANGELOG.md`                         | —          | sim    |
| Escolha de MAJOR/MINOR/PATCH                        | —          | sim    |
| Criação e push da tag                               | —          | sim    |

## 4. Runbook de release (8 passos)

Pré-requisito: árvore limpa e CI verde em `main`.

1. **Atualize a base e confirme a árvore.**
   ```bash
   git switch main
   git pull --ff-only
   git status --short
   ```
2. **Cure o `CHANGELOG.md`.** Transforme a seção em aberto em `## [X.Y.Z] - AAAA-MM-DD`, cobrindo Adicionado/Alterado/Corrigido/Migração. O release extrai exatamente essa seção para o corpo da GitHub Release.
3. **Suba a versão sem criar tag.** `npm version minor --no-git-tag-version` (troque por `patch`/`major` conforme a seção 1). Isso atualiza `package.json` e `package-lock.json`; a tag vem depois do gate.
4. **Rode o gate completo.** `npm run release:check` — na ordem: `check:version`, `verify`, `e2e`, `test:e2e:offline`, `check:fidelity`, `build`, `check:bundle`. A primeira falha aborta.
5. **Commit e push em `main`.**
   ```bash
   git add package.json package-lock.json CHANGELOG.md
   git commit -m "chore(release): vX.Y.Z"
   git push origin main
   ```
6. **Confirme o deploy do site.** O `ci.yml` publica o commit em Pages. Só siga quando `https://ils15.github.io/geoaltitude/version.json` mostrar a versão nova.
7. **Crie e empurre a tag anotada.**
   ```bash
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   ```
8. **Verifique a Release.** Em `github.com/ils15/geoaltitude/actions`, o `release.yml` deve ter concluído `verify` e `web`; em `releases/tag/vX.Y.Z`, o corpo deve conter a seção do CHANGELOG e o asset `opengeoaltitude-selfhost-vX.Y.Z.zip`.

### 4.1 Falhas comuns

| Sintoma do gate                      | Causa provável                                     | Correção                                      |
| ------------------------------------ | -------------------------------------------------- | --------------------------------------------- |
| `check-version` falha em `semver`    | Versão com zero à esquerda ou formato inválido     | Usar `X.Y.Z` estrito                          |
| `check-version` falha em `CHANGELOG` | Topo do CHANGELOG não é a versão do `package.json` | Curar/renomear a seção                        |
| `check-version` falha na tag         | Tag empurrada não é `v<version>`                   | Recriar a tag correta                         |
| `check:bundle` falha em tamanho      | Dependência nova ou chunk inesperadamente grande   | Investigar o chunk antes de subir o limite    |
| `check:bundle` falha em precedência  | `modulepreload`/import estático de PDF ou planilha | Revisar `codeSplitting` e `import()` dinâmico |
| `check-docs` falha                   | Link relativo para arquivo movido/removido         | Corrigir o link ou o alvo                     |
| Release sem seção no corpo           | CHANGELOG sem `## [X.Y.Z]` no momento da tag       | Corrigir o CHANGELOG, refazer o bump e a tag  |

## 5. Verificação pós-deploy

> **`version.json` só existe no Pages depois do deploy que inclui a feature.** O arquivo é emitido pelo build (`emit-version-json` em `vite.config.ts`): enquanto o Pages ainda serve a versão anterior, `/version.json` pode responder **404** — isso não é defeito. Só cheque o endpoint depois que o job `deploy` do `ci.yml` concluir para o commit em questão.

- **Versão em runtime:** `curl -s https://ils15.github.io/geoaltitude/version.json` deve devolver `version`, `commit` (no CI) e `builtAt`. O rodapé do app mostra a mesma versão via `__APP_VERSION__`.
- **Service worker ativo:** DevTools → Application → Service Workers deve mostrar o SW ativado e controlando a página; Cache Storage deve conter o precache e a rota `export-chunks` após uma exportação.
- **Offline real:** carregue a página, ative "Offline" no DevTools e recarregue. A aba de lote, as conversões e o EGM96 devem continuar funcionando; exportar XLSX/PDF só funciona depois de um primeiro uso com rede.
- **Smoke do fluxo:** use os dados de exemplo e processe 13 pontos. Se o modelo responder `fora_grid` em massa, a API do IBGE mudou/indisponível — não é release válida.

### 5.1 Checklist rápido pós-release

- [ ] `version.json` na URL pública mostra a versão recém-tagueada;
- [ ] Release no GitHub tem corpo (seção do CHANGELOG) e o zip anexado;
- [ ] Service worker ativo e controlando a página;
- [ ] Fluxo demo processa 13 pontos com `H` coerente;
- [ ] Nenhum alarme novo em Actions depois do push da tag.

## 6. Rollback

- **Site (Pages):** reverta o commit problemático em `main` (`git revert <sha>` + push). O CI reconstrói e republica o estado anterior. Evite "re-rodar" um deploy antigo: o artefato de Pages pertence à execução que o gerou.
- **Release/tag:** delete a Release e a tag e publique uma correção:
  ```bash
  gh release delete vX.Y.Z --yes
  git push origin --delete vX.Y.Z
  git tag -d vX.Y.Z
  ```
  Prefira um `PATCH` novo quando o problema for corrigível; delete a tag apenas se ela nunca deveria ter existido.
- **PWA/service worker travado:** o `autoUpdate` + `cleanupOutdatedCaches` instala a versão nova no próximo carregamento. Se um cliente ficar preso, um hard reload resolve; em último caso, DevTools → Application → Unregister e limpar os caches. Os nomes dos assets têm hash, então uma versão antiga não mistura chunks novos.

## 7. Convenção de commits

Recomendado (não imposto): `tipo(escopo): resumo` no imperativo, por exemplo `fix(batch): preserva ordem quando o lote se subdivide` ou `docs(release): runbook de rollback`. Não há `commitlint` nem hook bloqueando — o que é obrigatório é o `CHANGELOG.md` curado e o gate de versão.

## 8. Por que release manual

A release é deliberada: tag anotada + CHANGELOG curado + `check-version`, sem `semantic-release` nem `release-please`. O raciocínio completo (incluindo por que as ferramentas automáticas foram rejeitadas) está em [`adr/0002-release-manual.md`](adr/0002-release-manual.md). Em resumo: o histórico de commits não segue Conventional Commits de forma consistente, e o texto voltado ao usuário é curado, não derivado de mensagens internas.
