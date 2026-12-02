#!/usr/bin/env node
/* global process, console -- script de release roda no Node, não no bundle de browser */
/**
 * Gate de versão (Node puro, sem dependências).
 *
 * Uma release só é coerente se a mesma versão aparecer em todos os lugares que
 * o usuário e o GitHub leem. Este script falha (exit 1) quando:
 *
 *   a) `package.json.version`, `package-lock.json.version` e
 *      `package-lock.json.packages[""].version` divergem, ou a versão não é
 *      SemVer 2.0.0 válida (pré-release `-rc.1` e build `+sha` são aceitos,
 *      zeros à esquerda não);
 *   b) `package.json.version` não é a primeira versão citada no topo do
 *      `CHANGELOG.md` (formato `## [x.y.z] - YYYY-MM-DD`);
 *   c) a env `GITHUB_REF_NAME` começa com `v` e a tag não é `v<version>`
 *      (só existe em execuções de GitHub Actions de tag);
 *   d) alguma das fontes não existe ou não é JSON válido.
 *
 * Imprime a versão resolvida, uma linha por checagem e um resumo final.
 * Uso: node scripts/check-version.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
/** SemVer 2.0.0 ancorada (semver.org): rejeita zeros à esquerda e aceita pré-release/build. */
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
/** `## [1.1.0] - 2026-12-02` (aceita hífen, en dash e travessão como separador). */
const CHANGELOG_HEADING = /^##\s*\[([^\]]+)\]\s*[—–-]\s*(\d{4}-\d{2}-\d{2})\s*$/gm;

const failures = [];

/** Lê um arquivo relativo à raiz do repositório, falhando com mensagem clara. */
function read(relative) {
  try {
    return readFileSync(join(ROOT, relative), 'utf8');
  } catch {
    console.error(`check-version: não foi possível ler ${relative} em ${ROOT}`);
    process.exit(1);
  }
}

function readJson(relative) {
  try {
    return JSON.parse(read(relative));
  } catch (error) {
    console.error(`check-version: ${relative} não é JSON válido (${error.message})`);
    process.exit(1);
  }
}

function report(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${detail}`);
  if (!ok) failures.push(`${label} (${detail})`);
}

const pkg = readJson('package.json');
const lock = readJson('package-lock.json');
const changelog = read('CHANGELOG.md');

const version = pkg.version;
console.log(`Versão resolvida: ${version ?? '(ausente em package.json)'}\n`);

// (a) package.json == package-lock.json == package-lock.json.packages[""]
report(
  'semver',
  typeof version === 'string' && SEMVER.test(version),
  typeof version === 'string' ? version : 'package.json sem "version"'
);
report('package-lock.version', lock.version === version, `lock=${lock.version ?? '(ausente)'} · pkg=${version}`);
const lockRootVersion = lock.packages?.['']?.version;
report(
  'package-lock.packages[""].version',
  lockRootVersion === version,
  `lock.packages[""]=${lockRootVersion ?? '(ausente)'} · pkg=${version}`
);

// (b) primeira versão citada no topo do CHANGELOG.md
const firstHeading = CHANGELOG_HEADING.exec(changelog);
CHANGELOG_HEADING.lastIndex = 0;
report(
  'CHANGELOG (topo)',
  firstHeading !== null && firstHeading[1] === version,
  firstHeading
    ? `changelog=${firstHeading[1]} (${firstHeading[2]}) · pkg=${version}`
    : 'nenhum cabeçalho "## [x.y.z] - YYYY-MM-DD" encontrado'
);

// (c) tag do GitHub == v<version> (só quando a env existe)
const refName = process.env.GITHUB_REF_NAME;
if (refName) {
  const isTag = refName.startsWith('v');
  report(
    'tag GITHUB_REF_NAME',
    !isTag || refName === `v${version}`,
    isTag ? `tag=${refName} · esperado=v${version}` : `ref=${refName} (não é tag, checagem ignorada)`
  );
} else {
  console.log('skip tag GITHUB_REF_NAME: env ausente (execução local)');
}

console.log('');
if (failures.length > 0) {
  console.error('check-version: versão inconsistente entre fontes');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `check-version: OK — versão ${version} consistente em package.json, lock, CHANGELOG${refName ? ' e tag' : ''}.`
);
