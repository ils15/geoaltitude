#!/usr/bin/env node
/* global process, console, TextEncoder -- script de build roda no Node, não no bundle de browser */
/**
 * Gera `dist/novidades.html` a partir do `CHANGELOG.md` (fonte única de verdade),
 * sem dependências externas.
 *
 * O Markdown é convertido por um subconjunto estrito, suficiente para o arquivo
 * real: títulos `#`/`##`/`###`, listas `-` com continuação indentada, negrito
 * `**x**`, inline code `` `x` ``, links `[texto](url)` (apenas `http(s)` e
 * caminhos relativos), parágrafos e `---`. Todo texto é escapado (`& < > " '`)
 * antes de qualquer marcação; HTML embutido no Markdown nunca é executado.
 *
 * A saída não tem `<script>`: a página é 100% estática. O rodapé injeta a versão
 * atual do `package.json` e, quando o CHANGELOG define a tag daquela versão
 * (`[x.y.z]: https://…/releases/tag/vx.y.z`), linka a release no GitHub.
 *
 * Uso:
 *   node scripts/build-changelog-page.mjs [--out=dist/novidades.html] [--base=/geoaltitude/]
 *
 * O `--base` controla o link "voltar": `/geoaltitude/` no GitHub Pages e `./`
 * no build default. O plugin `emit-changelog-page` (vite.config.ts) chama este
 * script no `closeBundle`, depois do build e do PWA.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DEFAULT_OUT = join(ROOT, 'dist', 'novidades.html');

/** Escapa texto para HTML. Aplicado antes de qualquer tag — nunca depois. */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Só `http(s)` e caminhos relativos são aceitos como destino de link.
 * Protocolo-relativo (`//host`), links absolutos de raiz (`/…`) e esquemas
 * arbitrários (`javascript:`, `data:`) são rejeitados — o texto fica sem link.
 */
function safeHref(raw) {
  const url = String(raw).trim();
  if (url === '') return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('//') || url.startsWith('/')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  return url;
}

const INLINE = /`([^`]+)`|\[([^\]]+)\]\(([^()\s]*(?:\([^()]*\)[^()\s]*)*)\)|\*\*([^*]+)\*\*/;

/** Converte inline: code, link e negrito; o resto é texto escapado. */
function renderInline(text) {
  // Regex local por chamada: a recursão de negrito/link não pode zerar o
  // `lastIndex` do laço externo.
  const pattern = new RegExp(INLINE.source, 'g');
  let html = '';
  let last = 0;

  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    html += escapeHtml(text.slice(last, match.index));

    if (match[1] !== undefined) {
      html += `<code>${escapeHtml(match[1])}</code>`;
    } else if (match[2] !== undefined) {
      const label = renderInline(match[2]);
      const href = safeHref(match[3]);
      html += href === null ? label : `<a href="${escapeHtml(href)}">${label}</a>`;
    } else {
      html += `<strong>${renderInline(match[4])}</strong>`;
    }

    last = pattern.lastIndex;
  }

  return html + escapeHtml(text.slice(last));
}

/**
 * Converte o Markdown usado no CHANGELOG em blocos HTML.
 * Devolve `{ html, refs }`, onde `refs` mapeia `[versão]: url` (link da release).
 */
function renderMarkdown(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  const refs = new Map();
  let paragraph = [];
  let list = null;

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push(`<p>${renderInline(paragraph.join(' '))}</p>`);
      paragraph = [];
    }
  };

  const flushList = () => {
    if (list !== null) {
      if (list.length > 0) {
        blocks.push(`<ul>${list.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ul>`);
      }
      list = null;
    }
  };

  const flushAll = () => {
    flushParagraph();
    flushList();
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (trimmed === '') {
      flushAll();
      continue;
    }

    // Definição de link por referência (`[1.2.0]: https://…`): não renderiza,
    // mas alimenta o link da release no rodapé.
    const ref = /^\[([^\]]+)\]:\s*(\S+)\s*$/.exec(trimmed);
    if (ref !== null) {
      flushAll();
      refs.set(ref[1].trim(), ref[2]);
      continue;
    }

    if (/^-{3,}$/.test(trimmed)) {
      flushAll();
      blocks.push('<hr />');
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading !== null) {
      flushAll();
      // A página já tem <h1>; o Markdown começa em <h2> sem pular níveis.
      const level = Math.min(heading[1].length + 1, 6);
      blocks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      continue;
    }

    const listItem = /^[-*]\s+(.+)$/.exec(line);
    if (listItem !== null) {
      flushParagraph();
      if (list === null) list = [];
      list.push(listItem[1].trim());
      continue;
    }

    // Continuação indentada de um item de lista (quebra de linha do Markdown).
    if (list !== null && /^\s+/.test(line)) {
      list[list.length - 1] += ` ${trimmed}`;
      continue;
    }

    if (list !== null) flushList();
    paragraph.push(trimmed);
  }

  flushAll();
  return { html: blocks.join('\n'), refs };
}

const CSS = `:root{color-scheme:light dark;--bg:#f8fafc;--card:#fff;--fg:#1e293b;--muted:#64748b;--line:#e2e8f0;--accent:#004a8e}
@media (prefers-color-scheme:dark){:root{--bg:#0f172a;--card:#1e293b;--fg:#e2e8f0;--muted:#94a3b8;--line:#334155;--accent:#7cc4ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:46rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}a{color:var(--accent)}
h1{margin:.2rem 0 .4rem;font-size:1.9rem;line-height:1.2}h2,h3,h4{margin:1.75rem 0 .5rem;line-height:1.3}
h3{margin-top:2.5rem;padding-top:1.5rem;border-top:1px solid var(--line)}p,ul{margin:.6rem 0}ul{padding-left:1.35rem}li{margin:.3rem 0}
code{padding:.1em .35em;border:1px solid var(--line);border-radius:.3rem;background:var(--card);font-size:.9em}
hr{margin:2rem 0;border:0;border-top:1px solid var(--line)}.back,.lead,footer{color:var(--muted);font-size:.9rem}
footer{margin-top:3rem;padding-top:1.5rem;border-top:1px solid var(--line)}footer p{margin:.3rem 0}`;

/** Normaliza o `--base` do Vite para o link de volta (`/base/` ou `./`). */
function normalizeBase(base) {
  if (typeof base !== 'string' || !base.startsWith('/')) return './';
  return base.endsWith('/') ? base : `${base}/`;
}

function readVersion() {
  const pkgPath = join(ROOT, 'package.json');
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    if (typeof pkg.version !== 'string' || pkg.version === '') throw new Error('campo "version" ausente');
    return pkg.version;
  } catch (error) {
    throw new Error(`não foi possível ler a versão de package.json (${error.message})`, { cause: error });
  }
}

/** Monta o documento completo. Exportado para reuso/testes. */
export function renderChangelogPage(markdown, { version, base = './', title = 'Novidades — OpenGeoaltitude' }) {
  const { html, refs } = renderMarkdown(markdown);
  if (html.trim() === '') {
    throw new Error('CHANGELOG.md não tem conteúdo renderizável — a página de novidades ficaria vazia');
  }

  const navHref = normalizeBase(base);
  const releaseRaw = refs.get(version);
  const releaseHref = releaseRaw ? safeHref(releaseRaw) : null;
  const release = releaseHref
    ? ` · <a href="${escapeHtml(releaseHref)}" rel="noopener noreferrer">Ver release v${escapeHtml(
        version
      )} no GitHub ↗</a>`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="Histórico de versões e mudanças do OpenGeoaltitude, gerado a partir do CHANGELOG.md." />
<link rel="icon" href="favicon.svg" />
<style>${CSS}</style>
</head>
<body>
<main>
<header>
<a class="back" href="${escapeHtml(navHref)}">← Voltar para o app</a>
<h1>Novidades</h1>
<p class="lead">Histórico de versões gerado de <code>CHANGELOG.md</code>.</p>
</header>
${html}
<footer>
<p>OpenGeoaltitude <strong>v${escapeHtml(version)}</strong>${release}</p>
<p><a href="${escapeHtml(navHref)}">Abrir o app</a></p>
</footer>
</main>
</body>
</html>
`;
}

/**
 * Lê o CHANGELOG, monta a página e grava no destino. Falha com mensagem clara
 * quando o CHANGELOG ou a versão não existem.
 */
export function buildChangelogPage({
  changelogPath = join(ROOT, 'CHANGELOG.md'),
  outPath = DEFAULT_OUT,
  base = './',
} = {}) {
  if (!existsSync(changelogPath)) {
    throw new Error(`CHANGELOG.md não encontrado em ${changelogPath} — ele é a fonte da página de novidades`);
  }

  const markdown = readFileSync(changelogPath, 'utf8');
  const version = readVersion();
  const html = renderChangelogPage(markdown, { version, base });

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html);
  return { outPath, version, bytes: new TextEncoder().encode(html).length };
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const arg = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);

  try {
    const out = arg('out');
    const result = buildChangelogPage({
      outPath: out ? resolve(process.cwd(), out) : DEFAULT_OUT,
      base: arg('base') ?? './',
    });
    const relative = result.outPath.startsWith(ROOT) ? result.outPath.slice(ROOT.length + 1) : result.outPath;
    console.log(`changelog-page: ${relative} (v${result.version}, ${result.bytes} bytes)`);
  } catch (error) {
    console.error(`changelog-page: ${error.message}`);
    process.exit(1);
  }
}
