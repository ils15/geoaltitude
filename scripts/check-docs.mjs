#!/usr/bin/env node
/* global process, console -- script de docs roda no Node, não no bundle de browser */
/**
 * Validador de links relativos em Markdown (Node puro, sem dependências).
 *
 * Percorre os `*.md` da raiz e, recursivamente, os de `docs/`. Para cada link
 * `[texto](destino)` (inclui imagens `![...](...)`), resolve o destino contra o
 * diretório do próprio arquivo e falha (exit 1) quando o alvo não existe.
 *
 * Ignorados de propósito:
 *   - URLs externas (`https:`, `mailto:`, …) e protocolo-relativas (`//`);
 *   - âncoras puras (`#secao`) e o fragmento/query do destino;
 *   - qualquer coisa dentro de blocos de código cercados (``` ou ~~~), para que
 *     exemplos de Markdown em documentação não virem falso positivo;
 *   - diretórios de build/artefatos (node_modules, dist, .pantheon, …).
 *
 * Uso: node scripts/check-docs.mjs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DOCS_DIR = join(ROOT, 'docs');
const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.pantheon',
  'coverage',
  'playwright-report',
  'test-results',
]);
const FENCE = /^\s*(?:`{3,}|~{3,})/;
const LINK = /\]\(([^)]*)\)/g;
const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i;

/** `true` para um destino que não é caminho de arquivo relativo. */
function isSkippable(target) {
  return !target || target.startsWith('#') || target.startsWith('//') || EXTERNAL.test(target);
}

/** Coleta os `.md` de um diretório, descendo apenas em subdiretórios permitidos. */
function collectMarkdown(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) collectMarkdown(full, acc);
    } else if (extname(entry.name).toLowerCase() === '.md') {
      acc.push(full);
    }
  }
  return acc;
}

/** Markdown da raiz (não recursivo) + todos os `.md` sob `docs/`. */
function markdownFiles() {
  const rootFiles = readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isFile() && extname(entry.name).toLowerCase() === '.md')
    .map((entry) => join(ROOT, entry.name));
  return [...rootFiles, ...collectMarkdown(DOCS_DIR)].sort();
}

/** Extrai o destino de um link, removendo `<...>`, título, query e fragmento. */
function normalizeTarget(raw) {
  let target = raw.trim();
  if (target.startsWith('<')) {
    const end = target.indexOf('>');
    target = end === -1 ? target.slice(1) : target.slice(1, end);
  } else {
    target = target.split(/\s+/)[0];
  }
  target = target.split('#')[0].split('?')[0];
  try {
    return decodeURI(target).trim();
  } catch {
    return target.trim();
  }
}

function main() {
  const failures = [];
  let checked = 0;
  const files = markdownFiles();

  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    let inFence = false;

    lines.forEach((line, index) => {
      if (FENCE.test(line)) {
        inFence = !inFence;
        return;
      }
      if (inFence) return;

      for (const match of line.matchAll(LINK)) {
        const target = normalizeTarget(match[1]);
        if (isSkippable(target)) continue;
        checked++;

        const absolute = target.startsWith('/') ? resolve(ROOT, `.${target}`) : resolve(dirname(file), target);
        if (!existsSync(absolute)) {
          failures.push(`${file.slice(ROOT.length + 1)}:${index + 1} -> ${target}`);
        }
      }
    });
  }

  if (failures.length > 0) {
    console.error(`check-docs: ${failures.length} link(s) relativo(s) sem alvo`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }

  console.log(`check-docs: OK — ${checked} link(s) relativo(s) em ${files.length} arquivo(s) Markdown.`);
}

main();
