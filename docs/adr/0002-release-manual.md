# ADR 0002 — Release manual com tag e CHANGELOG curado

- **Status:** aceito
- **Data:** 2026-12-02
- **Contexto do plano:** `higiene-modernizacao-2026`

## Contexto

O projeto publica no GitHub Pages a cada push em `main` e distribui builds web zippados por tag. O `CHANGELOG.md` segue o formato Keep a Changelog em português, escrito para o usuário final (o que mudou e como migrar), não derivado de mensagens de commit.

O histórico de commits **não** aplica Conventional Commits de forma consistente: há mensagens descritivas, em português, sem prefixo obrigatório. Não existe `commitlint` nem intenção de impor um.

## Decisão

A release é um ato humano e deliberado:

1. Curar a seção `## [X.Y.Z] - AAAA-MM-DD` no `CHANGELOG.md`.
2. Subir `package.json` e `package-lock.json` sem criar tag (`npm version --no-git-tag-version`).
3. Rodar `npm run release:check` (versão + verify + e2e + build + orçamento).
4. Commitar, pushar `main`, criar a tag anotada `vX.Y.Z` e pushar a tag.
5. O `release.yml` roda o `verify.yml` reutilizável, executa `scripts/check-version.mjs`, extrai a seção do CHANGELOG, builda com `--base=/geoaltitude/`, gera o zip e publica a GitHub Release.

`check-version` é o contrato: `package.json.version`, `package-lock.json.version`, `package-lock.json.packages[""].version`, o primeiro cabeçalho do CHANGELOG e a tag precisam concordar. Sem isso, o release falha antes do empacotamento.

## Por que não semantic-release / release-please

- **semantic-release** deriva versão e notas das mensagens de commit. Sem Conventional Commits confiáveis, ele produziria notas ruins ou exigiria reescrever o histórico. Também adicionaria um passo de release com credenciais e plugins, mais superfície do que o problema justifica.
- **release-please** resolveria a automação de versão, mas continuaria gerando o changelog a partir de commits e introduziria um PR de release intermediário. O texto deste projeto é curado e em pt-BR; a automação empurraria a curadoria para depois, sem remover o trabalho humano.
- O ganho real (não esquecer de subir a versão) já é coberto por `check:version` no CI e no release.

## Consequências

- **Positivas:** notas de release legíveis, versão coerente por construção, nenhuma dependência de release acoplada ao projeto.
- **Negativas:** existe um passo manual (bump + curadoria + tag) que pode ser esquecido ou feito fora de ordem.
- **Mitigação:** o runbook de 8 passos em [`../RELEASE.md`](../RELEASE.md); `npm run release:check` antes da tag; `check-version` falhando no release se a tag não casar com o CHANGELOG.
