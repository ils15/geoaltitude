#!/usr/bin/env node
/* global Buffer, console, process, structuredClone, URL -- script de build de geoides roda no Node, nunca no bundle de browser */
/**
 * Build/gate dos artefatos geoidais multimodelo (GEO1).
 *
 * Fatia S3: writer `scripts/geoid/format.mjs` e os gates que não dependem de
 * rede. Fatia S4: primeiro adapter real (`--build br`) e a prova de
 * equivalência bit a bit contra o HG25 publicado (`--check-equivalence br`).
 * Fatia S5: `--build br --write` publica o `.geo1` + manifesto e regenera o
 * info TypeScript lido pelo app.
 *
 * Uso:
 *   node scripts/build-geoid-grid.mjs --list
 *   node scripts/build-geoid-grid.mjs --roundtrip
 *   node scripts/build-geoid-grid.mjs --check
 *   node scripts/build-geoid-grid.mjs --build br [--write]
 *   node scripts/build-geoid-grid.mjs --check-equivalence br
 *   node scripts/build-geoid-grid.mjs --detect <arquivo>
 *   node scripts/build-geoid-grid.mjs --self-test [adapter]
 *   node scripts/build-geoid-grid.mjs --help
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildGeo1,
  decodeInt16Cm,
  encodeInt16Cm,
  GEO1_HEADER_BYTES,
  packMaskBits,
  readGeo1,
  sha256Hex,
} from './geoid/format.mjs';
import {
  BR_MODEL_FULL_ID,
  BR_MODEL_ID,
  BR_SOURCE_BIN,
  BR_SOURCE_MANIFEST,
  buildBrazilGeo1,
  compareFixtures,
  compareMetadata,
  compareNodes,
  hasDifferences,
} from './geoid/brazil.mjs';
import { ADAPTER_IDS, detectAll, formatNumber, selfTest } from './geoid/adapters/index.mjs';
import {
  buildNzGeo1,
  checkNzArtifact,
  NZ_GEO1_FILE,
  NZ_GEO1_MANIFEST,
  writeNzArtifacts,
} from './geoid/nz-geoid2016.mjs';
import {
  buildUsGeoid18,
  checkFidelity as checkUsArtifactFidelity,
  SAMPLE_SEED as US_SAMPLE_SEED,
  US_GEO1_FILE,
  US_GEO1_MANIFEST,
  US_SAMPLE_FIXTURE,
  writeUsArtifacts,
} from './geoid/us-geoid18.mjs';
import {
  AU_GEO1_FILE,
  AU_GEO1_MANIFEST,
  buildAuGeo1,
  checkAuArtifact,
  writeAuArtifacts,
} from './geoid/au-ausgeoid2020.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GEOID_DIR = join(ROOT, 'public/geoid');
const CANDIDATES_DIR = join(GEOID_DIR, 'candidates');
const BR_GEO1_FILE = join(GEOID_DIR, 'br-hgeohnor2025-v1.geo1');
const BR_GEO1_MANIFEST = join(GEOID_DIR, 'br-hgeohnor2025-v1.json');
const BR_GRID_INFO_TS = join(ROOT, 'src/lib/hgeohnor2025GridInfo.ts');
const F32_NODES = 20;
const I16_NODES = 12;

function usage() {
  console.log(`GEO1 — build e gates de geoides multimodelo

  node scripts/build-geoid-grid.mjs --list
      Lista os binários de public/geoid e de public/geoid/candidates — estes
      com prefixo candidates/, marca [candidato] e, havendo manifesto ao lado,
      bytes e binaryId. Candidatos ficam fora do precache e da UI.

  node scripts/build-geoid-grid.mjs --roundtrip
      Exercita o writer/leitor internos: layout, valores f32/int16, máscara, σ,
      flags e reprodutibilidade byte a byte. Não grava em public/.

  node scripts/build-geoid-grid.mjs --check
      Roda os invariantes do writer e valida todo *.geo1.bin publicado contra o
      manifesto JSON ao lado. Sem artefatos GEO1 ainda, valida só o contrato.

  node scripts/build-geoid-grid.mjs --build <id> [--write]
      Constrói o artefato GEO1 do modelo e imprime bytes/sha256. Sem --write fica
      em memória; com --write publica o .geo1 + manifesto. Modelos:
        br           hgeoHNOR2025 (HG25 publicado) → public/geoid/ e
                     src/lib/hgeohnor2025GridInfo.ts;
        us-geoid18   GEOID18 CONUS (g2018u0.bin, 1′) decimado a 2′ → candidato
                     em public/geoid/candidates/ + amostra do gate G1. Não entra
                     no precache; a UI o lista como Experimental, sem download
                     automático;
        nz-nzgeoid2016
                     NZGeoid2016 (SID ASCII LINZ, 1′) decimado a 2′ → candidato
                     em public/geoid/candidates/. O G1 roda no próprio build.
        au-ausgeoid2020
                     AUSGeoid2020 (NTv2/GSB da GA, 1′) decimado a 4′ com máscara
                     onshore/offshore (−999 = mar) → candidato em
                     public/geoid/candidates/. O G1 roda no próprio build.

  node scripts/build-geoid-grid.mjs --check-fidelity <id> [--portable|--fixture]
      Reexecuta o gate G1 do candidato já publicado contra a referência decimada.
      Sem flag, prefere a fonte oficial em cache e cai para a fixture portátil
      quando ela não existe. Com --portable (ou --fixture), força a fixture
      commitada em src/lib/__tests__/fixtures/ — é o modo do CI, sem cache.
      A saída declara origem: fonte|fixture; fonte e fixture ausentes é erro.
        us-geoid18  520 pontos aleatórios (seed 20191125) + 20 nós exatos; teto
                    max |Δ| ≤ 1,0 cm e P95 ≤ 0,6 cm;
        nz-nzgeoid2016
                    600 pontos aleatórios contra a fonte (520 na fixture), seed
                    fixa, 30 nós exatos e 20 nos dois lados do antimeridiano.
        au-ausgeoid2020
                    600 pontos aleatórios (seed fixa), 30 nós e 20 nós de costa
                    com máscara conferida nó a nó; teto max |Δ| ≤ 1,5 cm e
                    P95 ≤ 0,8 cm.

  node scripts/build-geoid-grid.mjs --check-equivalence <id>
      Compara o binário de origem com o GEO1 gerado: nós (ζ/σ/máscara),
      metadados e os 127 fixtures de paridade. Exit 1 se qualquer contador ≠ 0.
      Hoje só br.

  node scripts/build-geoid-grid.mjs --detect <arquivo>
      Roda o sniff de todos os adapters no arquivo e imprime quem reconhece,
      com a evidência (tamanho/magic/geometria). Exit 1 se ninguém reconhecer.
      Adapters: ${ADAPTER_IDS.join(', ')}.

  node scripts/build-geoid-grid.mjs --self-test [adapter]
      Para cada adapter (ou só o informado), parseia o fixture, avalia os
      canários e imprime a tabela adapter × canário × esperado × obtido × OK.
      Exit 1 se algum canário falhar.

  node scripts/build-geoid-grid.mjs --help
      Esta ajuda.`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function makeRoundTripInput() {
  const alphaValues = Array.from({ length: F32_NODES }, (_, index) => Math.fround(-2.5 + index * 0.125));
  const alphaMaskBits = Array.from({ length: F32_NODES }, (_, index) => index % 5 !== 3);
  const alphaSigma = Uint8Array.from({ length: F32_NODES }, (_, index) => (index * 7) % 41);

  const betaPhysical = Array.from({ length: I16_NODES }, (_, index) => (index - 4) * 1.37 + 0.11);
  const betaRaw = encodeInt16Cm(betaPhysical, { scale: 0.01 });

  return {
    models: [
      {
        id: 'alpha',
        title: 'Modelo Alpha',
        provider: 'Provedor Alpha',
        licenseId: 'CC_BY_4_0',
        licenseText: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
        version: 'v1',
        datum: 'WGS84',
        region: 'Teste',
        heightType: 'NORMAL',
        quantity: 'ZETA',
        kernel: 'BILINEAR',
        modelDate: 20260101,
        retrievedAt: 20260102,
        grids: ['ALPHA'],
      },
      {
        id: 'beta',
        title: 'Modelo Beta',
        provider: 'Provedor Beta',
        licenseId: 'PUBLIC_DOMAIN',
        licenseText: null,
        licenseUrl: null,
        version: null,
        datum: null,
        region: null,
        heightType: 'ORTHO',
        quantity: 'N',
        kernel: 'BILINEAR',
        modelDate: 20260202,
        retrievedAt: 20260203,
        grids: ['BETA'],
      },
    ],
    grids: [
      {
        id: 'ALPHA',
        model: 'alpha',
        quantity: 'ZETA',
        dtype: 'FLOAT32',
        orientation: 'ROW0_SOUTH',
        width: 5,
        height: 4,
        lat0: -10,
        lon0: -50,
        latStep: 0.5,
        lonStep: 0.5,
        values: alphaValues,
        mask: packMaskBits(alphaMaskBits),
        sigma: alphaSigma,
      },
      {
        id: 'BETA',
        model: 'beta',
        quantity: 'N',
        dtype: 'INT16',
        orientation: 'ROW0_NORTH',
        width: 4,
        height: 3,
        lat0: 5.25,
        lon0: 300,
        latStep: 0.25,
        lonStep: 0.25,
        values: betaRaw,
        scale: 0.01,
      },
    ],
    strings: ['fonte=roundtrip-interno'],
    _expected: {
      alphaValues,
      alphaMask: packMaskBits(alphaMaskBits),
      alphaSigma,
      betaRaw,
      betaPhysical,
    },
  };
}

function expectFailure(label, build) {
  try {
    build();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    assert(message.length > 0, `${label}: falhou sem mensagem.`);
    return message;
  }
  throw new Error(`${label}: o writer aceitou uma entrada inválida.`);
}

function verifyRoundTrip(input, parsed) {
  const expected = input._expected;
  assert(parsed.formatVersion === 1, `formatVersion=${parsed.formatVersion}`);
  assert(parsed.modelCount === input.models.length, `modelCount=${parsed.modelCount}`);
  assert(parsed.gridCount === input.grids.length, `gridCount=${parsed.gridCount}`);
  assert(parsed.header.headerBytes === GEO1_HEADER_BYTES, `headerBytes=${parsed.header.headerBytes}`);
  assert(parsed.payloadOffset % 8 === 0, `payloadOffset=${parsed.payloadOffset} não é múltiplo de 8`);
  assert(parsed.strings.includes('fonte=roundtrip-interno'), 'string extra ausente da string table');

  const alpha = parsed.grids.find((grid) => grid.id === 'ALPHA');
  const beta = parsed.grids.find((grid) => grid.id === 'BETA');
  assert(alpha && beta, 'grades ALPHA/BETA ausentes');

  assert(alpha.dtype === 'FLOAT32' && alpha.orientation === 'ROW0_SOUTH', 'ALPHA dtype/orientação');
  assert(beta.dtype === 'INT16' && beta.orientation === 'ROW0_NORTH', 'BETA dtype/orientação');
  assert(alpha.scale === 1 && alpha.offset === 0, 'ALPHA scale/offset');
  assert(beta.scale === Math.fround(0.01) && beta.offset === 0, 'BETA scale/offset');

  const alphaRaw = alpha.rawValues();
  for (let index = 0; index < alphaRaw.length; index += 1) {
    assert(Object.is(alphaRaw[index], Math.fround(expected.alphaValues[index])), `ALPHA nó ${index}`);
  }
  const betaRaw = beta.rawValues();
  for (let index = 0; index < betaRaw.length; index += 1) {
    assert(betaRaw[index] === expected.betaRaw[index], `BETA nó ${index}`);
    assert(
      Math.abs(decodeInt16Cm(betaRaw[index]) - expected.betaPhysical[index]) <= 0.0050000001,
      `BETA nó ${index}: físico`
    );
  }

  const alphaMask = alpha.maskBytes();
  for (let index = 0; index < alphaMask.length; index += 1) {
    assert(alphaMask[index] === expected.alphaMask[index], `ALPHA máscara byte ${index}`);
  }
  const alphaSigma = alpha.sigmaBytes();
  for (let index = 0; index < alphaSigma.length; index += 1) {
    assert(alphaSigma[index] === expected.alphaSigma[index], `ALPHA σ nó ${index}`);
  }
  assert(beta.maskKind === 'NONE', 'BETA não deveria ter máscara');
  assert(beta.sigmaOffset === 0, 'BETA não deveria ter σ');
  assert((parsed.flags & 0x2) !== 0, 'flags bit1 deveria estar ligado (ALPHA tem σ)');

  const betaModel = parsed.models.find((model) => model.id === 'beta');
  assert(betaModel && betaModel.licenseText === null, 'texto opcional ausente deveria voltar null');
  assert(alpha.modelId === 'alpha' && beta.modelId === 'beta', 'modelIndex → modelId');
}

function runSelfCheck() {
  const input = makeRoundTripInput();
  const first = buildGeo1(input);
  const second = buildGeo1(input);
  assert(Buffer.compare(first, second) === 0, 'dois builds da mesma entrada diferem');
  const sha256 = sha256Hex(first);
  assert(sha256 === sha256Hex(second), 'sha256 divergente entre builds');

  const parsed = readGeo1(first);
  verifyRoundTrip(input, parsed);

  const failures = [];
  failures.push(
    expectFailure('dataBytes errado', () => {
      const invalid = structuredClone(input);
      invalid.grids[0].dataBytes = invalid.grids[0].width * invalid.grids[0].height * 3;
      delete invalid._expected;
      buildGeo1(invalid);
    })
  );
  failures.push(
    expectFailure('width=0', () => {
      const invalid = structuredClone(input);
      invalid.grids[0].width = 0;
      delete invalid._expected;
      buildGeo1(invalid);
    })
  );
  failures.push(
    expectFailure('σ declarado ausente', () => {
      const invalid = structuredClone(input);
      invalid.grids[0].sigma = null;
      invalid.flags = 0x2;
      delete invalid._expected;
      buildGeo1(invalid);
    })
  );

  return { bytes: first.byteLength, sha256, parsed, failures };
}

function describeManifest(file) {
  const manifestPath = join(GEOID_DIR, file.replace(/\.(?:geo1|bin)$/, '.json'));
  if (!existsSync(manifestPath)) return 'sem manifesto';
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    return `manifesto ${manifest.sha256 ? `${manifest.sha256.slice(0, 12)}…` : '—'}`;
  } catch {
    return 'manifesto inválido';
  }
}

function verifyManifest(file, buffer) {
  const manifestPath = join(GEOID_DIR, file.replace(/\.(?:geo1|bin)$/, '.json'));
  assert(existsSync(manifestPath), `${file}: manifesto ${manifestPath} ausente`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert(manifest.bytes === buffer.byteLength, `${file}: manifesto bytes=${manifest.bytes}`);
  const digest = sha256Hex(buffer);
  assert(manifest.sha256 === digest, `${file}: manifesto sha256≠${digest}`);
  return digest;
}

function describeCandidateManifest(file) {
  const manifestPath = join(CANDIDATES_DIR, file.replace(/\.(?:geo1|bin)$/, '.json'));
  if (!existsSync(manifestPath)) return 'sem manifesto';
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const details = [];
    if (Number.isFinite(manifest.bytes)) details.push(`bytes ${manifest.bytes}`);
    if (typeof manifest.binaryId === 'string' && manifest.binaryId) details.push(`binaryId ${manifest.binaryId}`);
    if (manifest.sha256) details.push(`sha256 ${manifest.sha256.slice(0, 12)}…`);
    return details.length > 0 ? `manifesto ${details.join(' · ')}` : 'manifesto —';
  } catch {
    return 'manifesto inválido';
  }
}

function commandList() {
  if (!existsSync(GEOID_DIR)) {
    console.log(`public/geoid não existe em ${GEOID_DIR}`);
    return;
  }
  const files = readdirSync(GEOID_DIR)
    .filter((file) => file.endsWith('.bin') || file.endsWith('.geo1'))
    .sort();
  const candidateFiles = existsSync(CANDIDATES_DIR)
    ? readdirSync(CANDIDATES_DIR)
        .filter((file) => file.endsWith('.bin') || file.endsWith('.geo1'))
        .sort()
    : [];
  console.log(
    `public/geoid — ${files.length} binário(s) na raiz, ${candidateFiles.length} candidato(s) em candidates/`
  );
  for (const file of files) {
    const buffer = readFileSync(join(GEOID_DIR, file));
    const magic = buffer.subarray(0, 4).toString('latin1');
    const manifest = describeManifest(file);
    let detail = '';
    if (magic === 'GEO1') {
      try {
        const parsed = readGeo1(buffer);
        detail = ` · ${parsed.modelCount} modelo(s), ${parsed.gridCount} grade(s)`;
      } catch (error) {
        detail = ` · GEO1 inválido: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    console.log(`  ${file.padEnd(28)} ${String(buffer.byteLength).padStart(9)} B  ${magic}  ${manifest}${detail}`);
  }
  for (const file of candidateFiles) {
    const relative = `candidates/${file}`;
    const buffer = readFileSync(join(CANDIDATES_DIR, file));
    const magic = buffer.subarray(0, 4).toString('latin1');
    const manifest = describeCandidateManifest(file);
    let detail = '';
    if (magic === 'GEO1') {
      try {
        const parsed = readGeo1(buffer);
        detail = ` · ${parsed.modelCount} modelo(s), ${parsed.gridCount} grade(s)`;
      } catch (error) {
        detail = ` · GEO1 inválido: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    console.log(
      `  ${relative.padEnd(34)} ${String(buffer.byteLength).padStart(9)} B  ${magic}  ${manifest}${detail}  [candidato]`
    );
  }
}

function commandRoundTrip() {
  const { bytes, sha256, parsed, failures } = runSelfCheck();
  console.log('GEO1 roundtrip — writer/leitor internos');
  console.log(`  bytes:      ${bytes}`);
  console.log(`  sha256:     ${sha256}`);
  console.log(`  descritores: ${parsed.modelCount} modelo(s), ${parsed.gridCount} grade(s)`);
  console.log(`  strings:    ${parsed.strings.length}`);
  console.log('  f32:        20/20 nós, máscara e σ conferidos');
  console.log('  int16:      12/12 nós (cm) e orientation 1 conferidos');
  console.log('  determinismo: dois builds byte a byte idênticos');
  for (const message of failures) console.log(`  rejeição:   ${message}`);
  console.log('GEO1 roundtrip: OK');
}

function commandCheck() {
  const { bytes, sha256, parsed, failures } = runSelfCheck();
  console.log('GEO1 check');
  console.log(`  writer: layout 48/128/96 B, payloadOffset alinhado a 8, ${bytes} B`);
  console.log(`  writer: ${parsed.modelCount} modelos / ${parsed.gridCount} grades, sha256 ${sha256}`);
  console.log(`  writer: ${failures.length} entradas inválidas rejeitadas com mensagem`);
  console.log('  writer: strings determinísticas e dois builds idênticos');

  if (!existsSync(GEOID_DIR)) {
    console.log('  artefatos: public/geoid ausente — nada a verificar');
    console.log('GEO1 check: OK');
    return;
  }

  const artifacts = readdirSync(GEOID_DIR)
    .filter((file) => file.endsWith('.geo1') || file.endsWith('.geo1.bin'))
    .sort();
  if (artifacts.length === 0) {
    console.log('  artefatos: nenhum *.geo1 em public/geoid');
    console.log('GEO1 check: OK');
    return;
  }

  for (const file of artifacts) {
    const buffer = readFileSync(join(GEOID_DIR, file));
    const parsedArtifact = readGeo1(buffer);
    const digest = verifyManifest(file, buffer);
    console.log(
      `  artefato: ${file} — ${buffer.byteLength} B, ${parsedArtifact.modelCount} modelo(s), ` +
        `${parsedArtifact.gridCount} grade(s), sha256 ${digest.slice(0, 12)}…`
    );
  }
  console.log('GEO1 check: OK');
}

function unsupportedModel(id) {
  console.error(`Modelo "${id}" não suportado. Modelos desta fatia: br, us-geoid18, nz-nzgeoid2016, au-ausgeoid2020.`);
  process.exitCode = 2;
}

/** Escapa um texto para literal TS de aspas simples (o arquivo passa pelo Prettier). */
function tsString(value) {
  return `'${String(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

function buildBrazilManifest(result, sourceManifest) {
  const model = result.parsed.models[0];
  const grids = result.parsed.grids.map((grid) => {
    const source = sourceManifest.grids.find((item) => item.id === grid.id);
    return {
      id: grid.id,
      modelo: source?.modelo ?? model.id,
      width: grid.width,
      height: grid.height,
      nodes: grid.nodes,
      nosValidos: source?.nosValidos ?? null,
    };
  });

  return {
    format: 'GEO1',
    formatVersion: result.parsed.formatVersion,
    arquivo: 'br-hgeohnor2025-v1.geo1',
    bytes: result.bytes,
    sha256: result.sha256,
    binaryId: model.id,
    gradeVersao: sourceManifest.gradeVersao,
    modelo: {
      id: model.id,
      idCompleto: BR_MODEL_FULL_ID,
      title: model.title,
      provider: model.provider,
      licenseId: model.licenseId,
      licenseText: model.licenseText,
      datum: model.datum,
      region: model.region,
      heightType: model.heightType,
      quantity: model.quantity,
      kernel: model.kernel,
      modelDate: model.modelDate,
      retrievedAt: model.retrievedAt,
    },
    dims: {
      models: result.parsed.modelCount,
      gridCount: result.parsed.gridCount,
      nodes: result.totalNodes,
      grids,
    },
    datas: {
      modeloData: sourceManifest.modeloData,
      sondagemEm: sourceManifest.sondagemEm,
      geradoEm: sourceManifest.geradoEm ?? null,
    },
    fontes: {
      origem: {
        arquivo: 'hgeohnor2025-v1.bin',
        bytes: result.source.bytes,
        sha256: result.source.sha256,
      },
      manifesto: 'hgeohnor2025-v1.json',
      license: {
        id: model.licenseId,
        text: model.licenseText,
      },
    },
  };
}

function renderGridInfo(result, sourceManifest, manifest) {
  const grids = manifest.dims.grids
    .map(
      (grid) =>
        `    { id: ${tsString(grid.id)}, modelo: ${tsString(grid.modelo)}, width: ${grid.width}, ` +
        `height: ${grid.height}, nosValidos: ${grid.nosValidos ?? 0} },`
    )
    .join('\n');

  return `/**
 * hgeoHNOR2025 — metadados da grade offline GEO1 (gerado, não editar à mão).
 *
 * Produzido por \`node scripts/build-geoid-grid.mjs --build br --write\` a partir
 * do HG25 publicado (\`public/geoid/hgeohnor2025-v1.bin\`) e do manifesto sondado.
 * \`url\` é relativo à base do app (mesma convenção de \`geoid/egm2008-10.bin\`),
 * para funcionar na raiz e em subcaminho de GitHub Pages.
 *
 * \`legacy\` mantém o HG25 legível por uma release: se o \`.geo1\` falhar, o
 * carregador tenta o \`.bin\` e o lê pelo sniff do \`parseGeo1Grid\`.
 */
export const HGEOHNOR2025_GRID_INFO = {
  gradeVersao: ${tsString(sourceManifest.gradeVersao)},
  url: ${tsString('geoid/br-hgeohnor2025-v1.geo1')},
  bytes: ${manifest.bytes},
  sha256: ${tsString(manifest.sha256)},
  binaryId: ${tsString(manifest.binaryId)},
  modeloData: ${tsString(sourceManifest.modeloData)},
  sondagemEm: ${tsString(sourceManifest.sondagemEm)},
  reqmCm: ${sourceManifest.reqmCm ?? 0},
  estacoes: ${sourceManifest.estacoes ?? 0},
  legacy: {
    url: ${tsString('geoid/hgeohnor2025-v1.bin')},
    bytes: ${sourceManifest.bytes},
    sha256: ${tsString(sourceManifest.sha256)},
    gradeVersao: ${tsString(sourceManifest.gradeVersao)},
  },
  grids: [
${grids}
  ],
} as const;

export type HgeoHnor2025GridInfo = typeof HGEOHNOR2025_GRID_INFO;
`;
}

function writeBrazilArtifacts(result) {
  const sourceManifest = JSON.parse(readFileSync(BR_SOURCE_MANIFEST, 'utf8'));
  const manifest = buildBrazilManifest(result, sourceManifest);
  writeFileSync(BR_GEO1_FILE, result.buffer);
  writeFileSync(BR_GEO1_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(BR_GRID_INFO_TS, renderGridInfo(result, sourceManifest, manifest));
  return manifest;
}

function commandBuildUs(write) {
  const result = buildUsGeoid18();
  const grid = result.decimated;

  console.log('GEO1 build us-geoid18');
  console.log(`  fonte:      ${result.source.arquivo} — ${result.source.bytes} B, sha256 ${result.source.sha256}`);
  console.log(
    `  decimação:  1′ → 2′ (média de 4 vizinhos), ${grid.width}×${grid.height} (${grid.nodes} nós, ` +
      `${grid.validNodes} válidos)`
  );
  console.log(
    write
      ? `  destino:    ${US_GEO1_FILE.replace(ROOT, '')} + ${US_GEO1_MANIFEST.replace(ROOT, '')} + ` +
          `${US_SAMPLE_FIXTURE.replace(ROOT, '')}`
      : '  destino:    memória (use --write para publicar o candidato)'
  );
  console.log(`  modelo:     ${result.parsed.models[0].id} (${result.parsed.models[0].title})`);
  console.log(`  bytes:      ${result.bytes}`);
  console.log(`  sha256:     ${result.sha256}`);
  console.log(
    `  G1:         quantização max ${result.stats.quantization.maxCm.toFixed(4)} cm, ` +
      `P95 ${result.stats.quantization.p95Cm.toFixed(3)} cm (teto 1,0 / 0,6 cm)`
  );
  console.log(
    `  viés 2×2:   max ${result.stats.smoothing.maxCm.toFixed(3)} cm, ` +
      `P95 ${result.stats.smoothing.p95Cm.toFixed(3)} cm (meia célula a NE; fora do G1)`
  );
  if (write) {
    const { manifest } = writeUsArtifacts(result);
    console.log(
      `  manifesto:  ${manifest.arquivo} · binaryId ${manifest.binaryId} · verification ${manifest.verification}`
    );
  }
  if (result.stats.quantization.maxCm > 1.0 || result.stats.quantization.p95Cm > 0.6) {
    console.error('GEO1 build us-geoid18: FALHOU no gate G1 (quantização acima do teto)');
    process.exitCode = 1;
    return;
  }
  console.log('GEO1 build us-geoid18: OK');
}

function commandBuildNz(write) {
  const result = buildNzGeo1();
  const grid = result.decimated;
  const gate = result.fidelity;

  console.log('GEO1 build nz-nzgeoid2016');
  console.log(
    `  fonte:      ${result.source.path.replace(ROOT, '')} — ${result.source.bytes} B, sha256 ${result.source.sha256}`
  );
  console.log(
    `  fonte geom: ${result.source.width}×${result.source.height} 1′ (row0 norte, lon ${result.source.lon0}→${result.source.lonEast})`
  );
  console.log(
    `  decimação:  1′ → 2′ (média 2×2), ${grid.width}×${grid.height} (${grid.nodes} nós), ` +
      `row0 sul / lat0 ${result.grid.lat0} / lon0 ${result.grid.lon0}`
  );
  console.log(
    write
      ? `  destino:    ${NZ_GEO1_FILE.replace(ROOT, '')} + ${NZ_GEO1_MANIFEST.replace(ROOT, '')}`
      : '  destino:    memória (use --write para publicar o candidato)'
  );
  console.log(`  modelo:     ${result.parsed.models[0].id} (${result.parsed.models[0].title}, ${result.model.datum})`);
  console.log(`  bytes:      ${result.bytes}`);
  console.log(`  sha256:     ${result.sha256}`);
  console.log(
    `  G1:         ${gate.points} pontos (${gate.randomPoints} aleatórios, ${gate.exactNodes} nós, ` +
      `${gate.seamPoints} no antimeridiano) — max ${gate.maxDeltaCm.toFixed(3)} cm, ` +
      `P95 ${gate.p95DeltaCm.toFixed(3)} cm (teto 1,0 / 0,6 cm)`
  );
  console.log(
    `  costura:    180°/-180° Δ ${gate.equivalentAt180Cm.toFixed(6)} cm; ` +
      `separação mínima entre lados ${gate.seamMinMirrorDeltaCm.toFixed(3)} cm`
  );
  if (write) {
    const { manifest } = writeNzArtifacts(result);
    console.log(
      `  manifesto:  ${manifest.arquivo} · binaryId ${manifest.binaryId} · verification ${manifest.verification}`
    );
  }
  console.log('GEO1 build nz-nzgeoid2016: OK');
}

function commandBuildAu(write) {
  const result = buildAuGeo1();
  const grid = result.decimated;
  const gate = result.fidelity;

  console.log('GEO1 build au-ausgeoid2020');
  console.log(`  fonte:      ${result.source.arquivo} — ${result.source.bytes} B, sha256 ${result.source.sha256}`);
  console.log(
    `  fonte geom: ${result.source.width}×${result.source.height} 1′ (row0 sul, lon ${result.source.lon0}→` +
      `${round3(result.source.lonEast)}, convenção ${result.source.convention})`
  );
  console.log(
    `  decimação:  1′ → 4′ (média 4×4 com sentinela −999 ignorado), ${grid.width}×${grid.height} ` +
      `(${grid.nodes} nós, ${grid.validNodes} válidos), row0 sul / lat0 ${round3(grid.lat0)} / lon0 ${grid.lon0}`
  );
  console.log(
    write
      ? `  destino:    ${AU_GEO1_FILE.replace(ROOT, '')} + ${AU_GEO1_MANIFEST.replace(ROOT, '')}`
      : '  destino:    memória (use --write para publicar o candidato)'
  );
  console.log(`  modelo:     ${result.parsed.models[0].id} (${result.parsed.models[0].title}, ${result.model.datum})`);
  console.log(`  bytes:      ${result.bytes}`);
  console.log(`  sha256:     ${result.sha256}`);
  console.log(
    `  G1:         ${gate.points} pontos (${gate.randomPoints} aleatórios, ${gate.exactNodes} nós, ` +
      `${gate.coastPoints} de costa) — max ${gate.maxDeltaCm.toFixed(3)} cm, ` +
      `P95 ${gate.p95DeltaCm.toFixed(3)} cm (teto 1,5 / 0,8 cm)`
  );
  console.log(
    `  máscara:    ${gate.maskDiffs} nó(s) divergente(s); costa ${gate.coastMaskDiffs} vizinho(s) divergente(s)`
  );
  if (gate.decimationMaxCm !== null) {
    console.log(
      `  viés 4×4:   vs 1′ original max ${gate.decimationMaxCm.toFixed(3)} cm, ` +
        `P95 ${gate.decimationP95Cm.toFixed(3)} cm (informativo; fora do G1)`
    );
  }
  if (write) {
    const { manifest } = writeAuArtifacts(result);
    console.log(
      `  manifesto:  ${manifest.arquivo} · binaryId ${manifest.binaryId} · verification ${manifest.verification}`
    );
  }
  console.log('GEO1 build au-ausgeoid2020: OK');
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function commandBuild(id, write) {
  if (!id) {
    console.error('--build exige um <id> de modelo.');
    process.exitCode = 2;
    return;
  }
  if (id === 'nz-nzgeoid2016') {
    commandBuildNz(write);
    return;
  }
  if (id === 'us-geoid18') {
    commandBuildUs(write);
    return;
  }
  if (id === 'au-ausgeoid2020') {
    commandBuildAu(write);
    return;
  }
  if (id !== 'br') {
    unsupportedModel(id);
    return;
  }

  const result = buildBrazilGeo1();
  const grids = result.expected.grids
    .map((grid) => `${grid.id} ${grid.width}×${grid.height} (${grid.nodes} nós)`)
    .join(', ');

  console.log('GEO1 build br');
  console.log(
    `  fonte:      ${BR_SOURCE_BIN.replace(ROOT, '')} — ${result.source.bytes} B, sha256 ${result.source.sha256}`
  );
  console.log(
    write
      ? `  destino:    ${BR_GEO1_FILE.replace(ROOT, '')} + ${BR_GEO1_MANIFEST.replace(ROOT, '')} + ` +
          `${BR_GRID_INFO_TS.replace(ROOT, '')}`
      : '  destino:    memória (use --write para publicar em public/ e atualizar o info)'
  );
  console.log(`  modelo:     ${BR_MODEL_ID} (string table: ${BR_MODEL_FULL_ID})`);
  console.log(
    `  metadados:  modelDate ${result.expected.modelDate}, retrievedAt ${result.expected.retrievedAt}, ` +
      `versão ${result.expected.version}`
  );
  console.log(`  grades:     ${grids} — ${result.totalNodes} nós`);
  console.log(`  bytes:      ${result.bytes}`);
  console.log(`  sha256:     ${result.sha256}`);
  if (write) {
    const manifest = writeBrazilArtifacts(result);
    console.log(
      `  manifesto:  ${manifest.arquivo} · binaryId ${manifest.binaryId} · ${manifest.dims.grids.length} grade(s)`
    );
  }
  console.log('GEO1 build br: OK');
}

/**
 * Carrega os leitores TypeScript do app via SSR do Vite.
 *
 * O Node não resolve os imports sem extensão de `src/lib/*.ts` (os scripts são
 * `.mjs` e o app usa `moduleResolution: bundler`). O Vite já é dependência de
 * desenvolvimento; `ssrLoadModule` compila os módulos em memória e evita
 * duplicar a aritmética de amostragem no script.
 */
async function loadAppReaders() {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT,
    configFile: false,
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    return {
      legacy: await server.ssrLoadModule('/src/lib/hgeohnor2025Grid.ts'),
      geo1: await server.ssrLoadModule('/src/lib/geo1Grid.ts'),
      close: () => server.close(),
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}

function toArrayBuffer(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function printDiffs(label, diffs) {
  if (diffs.length === 0) return;
  console.log(`  ${label} — até 5 diferenças (de ${diffs.length}):`);
  for (const diff of diffs.slice(0, 5)) {
    console.log(`    ${typeof diff === 'string' ? diff : JSON.stringify(diff)}`);
  }
}

async function commandCheckEquivalence(id) {
  if (!id) {
    console.error('--check-equivalence exige um <id> de modelo.');
    process.exitCode = 2;
    return;
  }
  if (id !== 'br') {
    unsupportedModel(id);
    return;
  }

  const result = buildBrazilGeo1();
  const nodes = compareNodes(result.source, result.parsed);
  const metadata = compareMetadata(result.source, result.parsed, result.expected);

  const fixturesPath = join(ROOT, 'src/lib/__tests__/fixtures/hgeohnor2025-parity.json');
  const fixtures = JSON.parse(readFileSync(fixturesPath, 'utf8'));

  const readers = await loadAppReaders();
  let fixturesReport;
  try {
    const legacy = readers.legacy.parseHgeohnorGrid(result.source.buffer);
    const geo1 = readers.geo1.parseGeo1Grid(toArrayBuffer(result.buffer));
    fixturesReport = compareFixtures(fixtures.amostras, legacy, geo1);
  } finally {
    await readers.close();
  }

  const report = { nodes, metadata, fixtures: fixturesReport };
  const gridSummary = nodes.perGrid.map((grid) => `${grid.grid}: ${grid.nodes}`).join(', ');

  console.log('GEO1 check-equivalence br');
  console.log(
    `  fonte:      ${result.source.bytes} B, sha256 ${result.source.sha256}` +
      ` (${result.source.grids.map((grid) => grid.id).join(', ')})`
  );
  console.log(`  GEO1:       ${result.bytes} B, sha256 ${result.sha256}`);
  console.log(
    `  nós:        ${nodes.checked} comparados (${gridSummary}) — ` +
      `ζ ${nodes.zetaDiffs}, σ ${nodes.sigmaDiffs}, máscara ${nodes.maskDiffs}`
  );
  console.log(`  metadados:  ${metadata.checked} conferidos — ${metadata.diffs.length} diferenças`);
  console.log(
    `  fixtures:   ${fixturesReport.checked} comparados (${fixturesReport.fora} fora_grid) — ` +
      `ζ ${fixturesReport.valueDiffs}, σ ${fixturesReport.sigmaDiffs}, ` +
      `grade ${fixturesReport.gridDiffs}, cobertura ${fixturesReport.coverageDiffs}`
  );
  if (fixturesReport.valueDiffs > 0) {
    console.log(
      `  fixtures:   ζ f32 idêntico em ${fixturesReport.float32Equal}/${fixturesReport.checked - fixturesReport.fora}; ` +
        `máx Δ f64 ${fixturesReport.maxValueDelta.toExponential(3)} m — REGRESSÃO (esperado Δ = 0)`
    );
  }

  if (hasDifferences(report)) {
    printDiffs('nós', nodes.firstDiffs);
    printDiffs('metadados', metadata.diffs);
    printDiffs('fixtures', fixturesReport.diffs);
    console.error('GEO1 check-equivalence: FALHOU');
    process.exitCode = 1;
    return;
  }
  console.log('GEO1 check-equivalence: OK');
}

/** Remove bytes de controle de uma evidência (lixo binário não vira terminal quebrado). */
function sanitizeEvidence(text) {
  const cleaned = Array.from(String(text), (character) => {
    const code = character.codePointAt(0) ?? 0;
    if (code === 9 || code === 10 || code === 13) return ' ';
    return code < 32 || code === 127 ? '·' : character;
  }).join('');
  return cleaned.replace(/\s+/g, ' ').trim();
}

function commandDetect(file) {
  if (!file) {
    console.error('--detect exige um <arquivo>.');
    process.exitCode = 2;
    return;
  }
  let buffer;
  try {
    buffer = readFileSync(file);
  } catch (error) {
    console.error(
      `--detect: não foi possível ler "${file}": ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 2;
    return;
  }

  const results = detectAll(buffer);
  const matches = results.filter((result) => result.match);
  const width = Math.max(...ADAPTER_IDS.map((id) => id.length));

  console.log(`GEO1 detect — ${file} (${buffer.byteLength} B)`);
  for (const result of results) {
    const status = result.match ? 'RECONHECE' : 'não';
    console.log(`  ${result.id.padEnd(width)}  ${status.padEnd(9)}  ${sanitizeEvidence(result.evidence)}`);
  }
  if (matches.length === 0) {
    console.error('GEO1 detect: nenhum adapter reconheceu o arquivo.');
    process.exitCode = 1;
    return;
  }
  console.log(`GEO1 detect: ${matches.map((result) => result.id).join(', ')}`);
}

function commandCheckFidelityNz(portable = false) {
  const report = checkNzArtifact({ portable });
  const gate = report.fidelity;
  const reference = report.reference ?? report.source;
  let manifest = null;
  if (existsSync(NZ_GEO1_MANIFEST)) {
    manifest = JSON.parse(readFileSync(NZ_GEO1_MANIFEST, 'utf8'));
  }

  console.log('GEO1 check-fidelity nz-nzgeoid2016');
  console.log(`  artefato:   ${NZ_GEO1_FILE.replace(ROOT, '')} — ${report.bytes} B, sha256 ${report.sha256}`);
  console.log(`  origem:     ${reference.kind}`);
  console.log(
    `  fonte:      ${reference.path.replace(ROOT, '')} — ${reference.bytes} B, sha256 ${reference.sha256}` +
      (reference.kind === 'fixture' ? ' (fixture portátil decimada 2′)' : ' (fonte decimada 2′)')
  );
  if (manifest) {
    console.log(
      `  manifesto:  bytes ${manifest.bytes === report.bytes ? 'OK' : 'DIVERGE'} · ` +
        `sha256 ${manifest.sha256 === report.sha256 ? 'OK' : 'DIVERGE'} · ` +
        `verification ${manifest.verification}`
    );
  }
  console.log(
    `  pontos:     ${gate.randomPoints} aleatórios (seed ${manifest?.gate?.seed ?? 'fixa'}) + ` +
      `${gate.exactNodes} nós exatos + ${gate.seamPoints} no antimeridiano`
  );
  console.log(
    `  G1:         max |Δ| ${gate.maxDeltaCm.toFixed(3)} cm (teto 1,0) · ` +
      `P95 ${gate.p95DeltaCm.toFixed(3)} cm (teto 0,6)`
  );
  console.log(
    `  detalhe:    nós max ${gate.exactMaxDeltaCm.toFixed(3)} cm · ` +
      `antimeridiano max ${gate.seamMaxDeltaCm.toFixed(3)} cm`
  );
  console.log(
    `  antimerid.: 180°/-180° Δ ${gate.equivalentAt180Cm.toFixed(6)} cm · ` +
      `separação mínima entre lados ${gate.seamMinMirrorDeltaCm.toFixed(3)} cm (prova de não espelhamento)`
  );
  if (gate.decimationMaxCm !== null) {
    console.log(
      `  decimação:  vs fonte 1′ original max ${gate.decimationMaxCm.toFixed(3)} cm, ` +
        `P95 ${gate.decimationP95Cm.toFixed(3)} cm (informativo; o G1 é contra a fonte 2′ decimada)`
    );
  }
  if (manifest && (manifest.bytes !== report.bytes || manifest.sha256 !== report.sha256)) {
    console.error('GEO1 check-fidelity: manifesto não corresponde ao artefato.');
    process.exitCode = 1;
    return;
  }
  console.log('GEO1 check-fidelity: OK');
}

function commandCheckFidelityUs(portable = false) {
  const report = checkUsArtifactFidelity({ portable });
  const gate = report.fidelity;
  let manifest = null;
  if (existsSync(US_GEO1_MANIFEST)) {
    manifest = JSON.parse(readFileSync(US_GEO1_MANIFEST, 'utf8'));
  }

  console.log('GEO1 check-fidelity us-geoid18');
  console.log(`  artefato:   ${US_GEO1_FILE.replace(ROOT, '')} — ${report.bytes} B, sha256 ${report.sha256}`);
  const reference = report.reference;
  console.log(`  origem:     ${reference.kind}`);
  console.log(
    `  fonte:      ${reference.path.replace(ROOT, '')} — ${reference.bytes} B, sha256 ${reference.sha256}` +
      (reference.kind === 'source' ? ' (fonte decimada 2′)' : ' (fixture portátil decimada 2′)')
  );
  if (manifest) {
    console.log(
      `  manifesto:  bytes ${manifest.bytes === report.bytes ? 'OK' : 'DIVERGE'} · ` +
        `sha256 ${manifest.sha256 === report.sha256 ? 'OK' : 'DIVERGE'} · ` +
        `verification ${manifest.verification}`
    );
  }
  console.log(`  pontos:     ${gate.randomPoints} aleatórios (seed ${US_SAMPLE_SEED}) + ${gate.exactNodes} nós exatos`);
  console.log(
    `  G1:         max |Δ| ${gate.maxDeltaCm.toFixed(3)} cm (teto 1,0) · ` +
      `P95 ${gate.p95DeltaCm.toFixed(3)} cm (teto 0,6)`
  );
  if (gate.sourceKind === 'source') {
    console.log(
      `  amostra:    ${gate.randomPoints} aleatórios + ${gate.exactNodes} nós exatos — ` +
        `max ${gate.sampleMaxDeltaCm.toFixed(3)} cm · P95 ${gate.sampleP95DeltaCm.toFixed(3)} cm`
    );
  }
  console.log(
    `  detalhe:    aleatórios max ${gate.randomMaxDeltaCm.toFixed(3)} cm · ` +
      `nós exatos max ${gate.exactMaxDeltaCm.toFixed(3)} cm`
  );
  if (gate.maskDiffs > 0) {
    console.log(`  máscara:    ${gate.maskDiffs} nó(s) da referência inválidos no artefato`);
  }
  if (manifest && (manifest.bytes !== report.bytes || manifest.sha256 !== report.sha256)) {
    console.error('GEO1 check-fidelity: manifesto não corresponde ao artefato.');
    process.exitCode = 1;
    return;
  }
  if (!gate.passed) {
    console.error(
      `GEO1 check-fidelity us-geoid18: FALHOU no gate G1 ` +
        `(max ${gate.maxDeltaCm.toFixed(3)} / P95 ${gate.p95DeltaCm.toFixed(3)} cm; ` +
        `máscara ${gate.maskDiffs}; teto 1,0 / 0,6 cm).`
    );
    process.exitCode = 1;
    return;
  }
  console.log('GEO1 check-fidelity: OK');
}

function commandCheckFidelityAu(portable = false) {
  const report = checkAuArtifact({ portable });
  const gate = report.fidelity;
  const reference = report.reference ?? report.source;
  let manifest = null;
  if (existsSync(AU_GEO1_MANIFEST)) {
    manifest = JSON.parse(readFileSync(AU_GEO1_MANIFEST, 'utf8'));
  }

  console.log('GEO1 check-fidelity au-ausgeoid2020');
  console.log(`  artefato:   ${AU_GEO1_FILE.replace(ROOT, '')} — ${report.bytes} B, sha256 ${report.sha256}`);
  console.log(`  origem:     ${reference.kind}`);
  console.log(
    `  fonte:      ${reference.path.replace(ROOT, '')} — ${reference.bytes} B, sha256 ${reference.sha256}` +
      (reference.kind === 'source' ? ' (fonte decimada 4′)' : ' (fixture portátil decimada 4′)')
  );
  if (manifest) {
    console.log(
      `  manifesto:  bytes ${manifest.bytes === report.bytes ? 'OK' : 'DIVERGE'} · ` +
        `sha256 ${manifest.sha256 === report.sha256 ? 'OK' : 'DIVERGE'} · ` +
        `verification ${manifest.verification}`
    );
  }
  console.log(
    `  pontos:     ${gate.randomPoints} aleatórios (seed ${manifest?.buildParams?.seed ?? 'fixa'}) + ` +
      `${gate.exactNodes} nós + ${gate.coastPoints} de costa`
  );
  console.log(
    `  G1:         max |Δ| ${gate.maxDeltaCm.toFixed(3)} cm (teto 1,5) · ` +
      `P95 ${gate.p95DeltaCm.toFixed(3)} cm (teto 0,8)`
  );
  console.log(
    `  detalhe:    nós max ${gate.exactMaxDeltaCm.toFixed(3)} cm · ` +
      `aleatórios max ${gate.randomMaxDeltaCm.toFixed(3)} cm · costa max ${gate.coastMaxDeltaCm.toFixed(3)} cm`
  );
  console.log(
    `  máscara:    ${gate.maskDiffs} nó(s) divergente(s) · costa ${gate.coastMaskDiffs} vizinho(s) divergente(s)`
  );
  if (gate.decimationMaxCm !== null) {
    console.log(
      `  decimação:  vs fonte 1′ original max ${gate.decimationMaxCm.toFixed(3)} cm, ` +
        `P95 ${gate.decimationP95Cm.toFixed(3)} cm (informativo; o G1 é contra a fonte 4′ decimada)`
    );
  }
  if (manifest && (manifest.bytes !== report.bytes || manifest.sha256 !== report.sha256)) {
    console.error('GEO1 check-fidelity: manifesto não corresponde ao artefato.');
    process.exitCode = 1;
    return;
  }
  console.log('GEO1 check-fidelity: OK');
}

function commandCheckFidelity(id, portable = false) {
  if (!id) {
    console.error('--check-fidelity exige um <id> de candidato.');
    process.exitCode = 2;
    return;
  }
  if (id === 'nz-nzgeoid2016') {
    commandCheckFidelityNz(portable);
    return;
  }
  if (id === 'us-geoid18') {
    commandCheckFidelityUs(portable);
    return;
  }
  if (id === 'au-ausgeoid2020') {
    commandCheckFidelityAu(portable);
    return;
  }
  console.error(
    `--check-fidelity: "${id}" não tem gate de fidelidade nesta fatia. Hoje: nz-nzgeoid2016, us-geoid18, au-ausgeoid2020.`
  );
  process.exitCode = 2;
}

function commandSelfTest(id) {
  if (id && !ADAPTER_IDS.includes(id)) {
    console.error(`--self-test: adapter "${id}" desconhecido. Adapters: ${ADAPTER_IDS.join(', ')}.`);
    process.exitCode = 2;
    return;
  }
  const report = selfTest({ only: id ?? null });
  if (report.unknown) {
    console.error(`--self-test: adapter "${report.unknown}" desconhecido.`);
    process.exitCode = 2;
    return;
  }

  const adapterWidth = Math.max(10, ...report.rows.map((row) => row.adapter.length));
  const fixtureWidth = Math.max(18, ...report.rows.map((row) => row.fixture.length));
  const labelWidth = Math.max(24, ...report.rows.map((row) => row.label.length));

  console.log(`GEO1 self-test — ${report.adapters.join(', ')}`);
  console.log(
    `  ${'adapter'.padEnd(adapterWidth)}  ${'fixture'.padEnd(fixtureWidth)}  ${'canário'.padEnd(labelWidth)}  ` +
      `${'esperado'.padStart(12)}  ${'obtido'.padStart(12)}  OK`
  );
  for (const row of report.rows) {
    console.log(
      `  ${row.adapter.padEnd(adapterWidth)}  ${row.fixture.padEnd(fixtureWidth)}  ${row.label.padEnd(labelWidth)}  ` +
        `${formatNumber(row.expected).padStart(12)}  ${formatNumber(row.obtained).padStart(12)}  ` +
        `${row.ok ? 'OK' : 'FALHOU'}${row.error ? ` — ${sanitizeEvidence(row.error)}` : ''}`
    );
  }
  console.log(`GEO1 self-test: ${report.passed}/${report.total} canários OK`);
  if (report.passed !== report.total) process.exitCode = 1;
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === '--help' || command === '-h') {
    usage();
    process.exitCode = 0;
    return;
  }

  try {
    switch (command) {
      case '--list':
        commandList();
        break;
      case '--roundtrip':
        commandRoundTrip();
        break;
      case '--check':
        commandCheck();
        break;
      case '--build':
        commandBuild(args[1], args.includes('--write'));
        break;
      case '--check-equivalence':
        await commandCheckEquivalence(args[1]);
        break;
      case '--check-fidelity':
        commandCheckFidelity(args[1], args.includes('--portable') || args.includes('--fixture'));
        break;
      case '--detect':
        commandDetect(args[1]);
        break;
      case '--self-test':
        commandSelfTest(args[1]);
        break;
      default:
        console.error(`Comando desconhecido: ${command}\n`);
        usage();
        process.exitCode = 2;
    }
  } catch (error) {
    console.error(`build-geoid-grid: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    process.exitCode = 1;
  }
}

await main();
