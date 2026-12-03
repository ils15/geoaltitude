# ADR 0001 — Vite 8 e chunking sob Rolldown

- **Status:** aceito
- **Data:** 2026-12-02
- **Contexto do plano:** `higiene-modernizacao-2026`

## Contexto

O projeto estava em Vite 6, com a linha antiga acumulando advisories e sem os recursos de chunking do bundler novo. A migração para Vite 8 traz o Rolldown como bundler e muda a API de separação de chunks para `build.rolldownOptions.output.codeSplitting.groups`.

Não havia um arranjo anterior de `manualChunks` a ser traduzido: antes da migração não existia agrupamento explícito. `egm96` e `xlsx` já saíam como chunks automáticos dos `import()` dinâmicos, e o jsPDF não tinha chunk próprio — ia junto do chunk que o importasse. O que esta decisão cria, portanto, é agrupamento explícito onde antes havia só o comportamento padrão do bundler.

O app tem três chunks pesados com papéis diferentes: a grade EGM96 (~2,7 MB), o `xlsx` (importação de planilha) e o `jspdf` (exportação de PDF). Os dois últimos ficam fora do precache do PWA; o EGM96 precisa estar no precache para o modo offline.

## Decisão

1. Subir Vite para `^8`, Vitest para `^5` e `@vitejs/plugin-react` para `^6`, com Node mínimo `>= 22.12`.
2. Declarar em `vite.config.ts` dois grupos nomeados, **nesta ordem**:
   - `preload-helper` (`/preload-helper/`), antes de qualquer outro;
   - `jspdf` (`node_modules/(jspdf|canvg|html2canvas|dompurify)`).
3. Manter `egm96` e `xlsx` como chunks automáticos dos `import()` dinâmicos, sem grupo manual.
4. Proteger o resultado com `scripts/check-bundle.mjs` no CI e no `release:check`.

O grupo `preload-helper` é obrigatório e a ordem é load-bearing: o grupo `jspdf` tem `includeDependenciesRecursively` ligado por padrão. Sem um grupo anterior, o helper de preload era arrastado para dentro de `jspdf-*.js`; o entry passava a importá-lo estaticamente, `index.html` ganhava `modulepreload` do jspdf e, como o jspdf está em `globIgnores`, o app deixava de abrir offline.

## Consequências

- **Positivas:** jsPDF continua carregado só sob demanda; o helper fica num chunk pequeno e precacheado; o orçamento de bundle (entry ≤ 2,5 MB, EGM96 ≤ 3,2 MB, total ≤ 7,5 MB) passa a ser verificado no CI, não por inspeção manual.
- **Negativas:** o `codeSplitting` do Rolldown ainda é uma API em evolução; um upgrade de Vite pode exigir reescrever os grupos. A ordem dos grupos não é autoexplicativa — por isso o comentário no `vite.config.ts` e o teste de invariantes no `check-bundle`.
- **Mitigação:** `check:bundle` falha se faltar chunk esperado, se `index.html` pré-carregar PDF/planilha ou se o precache divergir do esperado. A regressão deixa de depender de memória humana.
