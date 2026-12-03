#!/usr/bin/env node
/* global Buffer, console, process, structuredClone, URL -- script de build de geoides roda no Node, nunca no bundle de browser */
/**
 * Build/gate dos artefatos geoidais multimodelo (GEO1).
 *
 * Esta é a fatia S3: o writer `scripts/geoid/format.mjs` e os gates que não
 * dependem de rede. Os subcomandos de construção de artefato real (`--build`)
 * entram nas fatias S4/S6.
 *
 * Uso:
 *   node scripts/build-geoid-grid.mjs --list
 *   node scripts/build-geoid-grid.mjs --roundtrip
 *   node scripts/build-geoid-grid.mjs --check
 *   node scripts/build-geoid-grid.mjs --help
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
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

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GEOID_DIR = join(ROOT, 'public/geoid');
const F32_NODES = 20;
const I16_NODES = 12;

function usage() {
  console.log(`GEO1 — build e gates de geoides multimodelo

  node scripts/build-geoid-grid.mjs --list
      Lista os binários de public/geoid e o estado do manifesto (bytes/sha256).

  node scripts/build-geoid-grid.mjs --roundtrip
      Exercita o writer/leitor internos: layout, valores f32/int16, máscara, σ,
      flags e reprodutibilidade byte a byte. Não grava em public/.

  node scripts/build-geoid-grid.mjs --check
      Roda os invariantes do writer e valida todo *.geo1.bin publicado contra o
      manifesto JSON ao lado. Sem artefatos GEO1 ainda, valida só o contrato.

  node scripts/build-geoid-grid.mjs --build <id>
      Reservado para S4/S6 (busca/recorte/gravação do modelo). Ainda não implementado.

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
  const manifestPath = join(GEOID_DIR, file.replace(/\.bin$/, '.json'));
  if (!existsSync(manifestPath)) return 'sem manifesto';
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    return `manifesto ${manifest.sha256 ? `${manifest.sha256.slice(0, 12)}…` : '—'}`;
  } catch {
    return 'manifesto inválido';
  }
}

function verifyManifest(file, buffer) {
  const manifestPath = join(GEOID_DIR, file.replace(/\.bin$/, '.json'));
  assert(existsSync(manifestPath), `${file}: manifesto ${manifestPath} ausente`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert(manifest.bytes === buffer.byteLength, `${file}: manifesto bytes=${manifest.bytes}`);
  const digest = sha256Hex(buffer);
  assert(manifest.sha256 === digest, `${file}: manifesto sha256≠${digest}`);
  return digest;
}

function commandList() {
  if (!existsSync(GEOID_DIR)) {
    console.log(`public/geoid não existe em ${GEOID_DIR}`);
    return;
  }
  const files = readdirSync(GEOID_DIR)
    .filter((file) => file.endsWith('.bin'))
    .sort();
  console.log(`public/geoid — ${files.length} binário(s)`);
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
    .filter((file) => file.endsWith('.geo1.bin'))
    .sort();
  if (artifacts.length === 0) {
    console.log('  artefatos: nenhum *.geo1.bin em public/geoid (S4/S6 ainda não publicaram)');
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

function commandBuild(id) {
  if (!id) {
    console.error('--build exige um <id> de modelo.');
    process.exitCode = 2;
    return;
  }
  console.error(`--build ${id}: implementação prevista para S4/S6 (busca, recorte e gravação).`);
  process.exitCode = 2;
}

const args = process.argv.slice(2);
const command = args[0];

if (!command || command === '--help' || command === '-h') {
  usage();
  process.exitCode = 0;
} else {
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
        commandBuild(args[1]);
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
