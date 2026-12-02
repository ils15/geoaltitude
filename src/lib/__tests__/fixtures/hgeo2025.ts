import type { HgeoResult } from '../../api';

/**
 * Capturas reais da API hgeoHNOR do IBGE (2026-12-02), seção 1.3 do plano
 * `.pantheon/deepwork/hgeohnor2025/PLAN.md`.
 *
 * As respostas são replicadas como a API devolve (ζ em `fator_conversao`,
 * incerteza em metros, `modelo` com versão e realização). Versão, realização e
 * DVB não são duplicados aqui: derive-os com `parseHgeoModel(response.modelo)`
 * para que as fixtures testem o parser, não uma cópia da sua saída.
 */

/** Data única das capturas — todas as consultas foram feitas no mesmo dia. */
export const HGEO2025_CAPTURED_AT = '2026-12-02';

export interface HgeoFixture2025 {
  /** Rótulo legível do ponto, usado em mensagens de teste. */
  readonly ponto: string;
  /** Coordenada consultada (SIRGAS2000), para chamadas de API em testes. */
  readonly lat: number;
  readonly lon: number;
  readonly capturedAt: string;
  /** Resposta literal da API. */
  readonly response: HgeoResult;
  /** Observação relevante para o caso de teste. */
  readonly nota?: string;
}

const capturedAt = HGEO2025_CAPTURED_AT;

/** #1 — Praça da Sé/SP: ζ = -3.078, ±0.064, IMBITUBA (DVB-I). */
export const HGEO2025_SAO_PAULO: HgeoFixture2025 = {
  ponto: 'São Paulo (Praça da Sé)',
  lat: -23.5505,
  lon: -46.6333,
  capturedAt,
  response: {
    fator_conversao: -3.078,
    incerteza: 0.064,
    lat: '-23.5505',
    long: '-46.6333',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
};

/** #2 — Macapá/AP: ζ = -23.021, ±0.035, SANTANA (DVB-S, dentro do polígono do Amapá). */
export const HGEO2025_MACAPA: HgeoFixture2025 = {
  ponto: 'Amapá (Macapá)',
  lat: 0.0349,
  lon: -51.0694,
  capturedAt,
  response: {
    fator_conversao: -23.021,
    incerteza: 0.035,
    lat: '0.0349',
    long: '-51.0694',
    modelo: 'hgeoHNOR2025_SANTANA',
  },
  nota: 'Único ponto da amostra em DVB-S: a grade 2′ de Santana cobre só o Amapá.',
};

/** #3 — Extremo sul do RS: ζ = 11.863, ±0.078, IMBITUBA. */
export const HGEO2025_RS_SUL: HgeoFixture2025 = {
  ponto: 'Extremo sul (RS)',
  lat: -33.7,
  lon: -53.4,
  capturedAt,
  response: {
    fator_conversao: 11.863,
    incerteza: 0.078,
    lat: '-33.7',
    long: '-53.4',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
};

/** #4 — Oceano Atlântico: fora_grid em todos os campos. */
export const HGEO2025_OCEANO: HgeoFixture2025 = {
  ponto: 'Oceano Atlântico',
  lat: -25,
  lon: -20,
  capturedAt,
  response: {
    fator_conversao: 'fora_grid',
    incerteza: 'fora_grid',
    lat: '-25',
    long: '-20',
    modelo: 'fora_grid',
  },
};

/** #5 — Acre oeste: ζ = 22.125, ±0.101, IMBITUBA (grade extra MAPGEO2015_OESTE removida). */
export const HGEO2025_ACRE_OESTE: HgeoFixture2025 = {
  ponto: 'Acre oeste',
  lat: -8,
  lon: -73,
  capturedAt,
  response: {
    fator_conversao: 22.125,
    incerteza: 0.101,
    lat: '-8',
    long: '-73',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
  nota: 'Antes retornava fora_grid/MAPGEO2015_OESTE; agora tem valor numérico na grade 2025.',
};

/** #6 — Manaus (Teatro Amazonas): ζ = -12.527, ±0.074, IMBITUBA. */
export const HGEO2025_MANAUS_TEATRO: HgeoFixture2025 = {
  ponto: 'Manaus (Teatro Amazonas)',
  lat: -3.1187,
  lon: -60.0233,
  capturedAt,
  response: {
    fator_conversao: -12.527,
    incerteza: 0.074,
    lat: '-3.1187',
    long: '-60.0233',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
};

/** #7 — Manaus (centro): ζ = -12.548, ±0.074, IMBITUBA. */
export const HGEO2025_MANAUS_CENTRO: HgeoFixture2025 = {
  ponto: 'Manaus (centro)',
  lat: -3.1019,
  lon: -60.025,
  capturedAt,
  response: {
    fator_conversao: -12.548,
    incerteza: 0.074,
    lat: '-3.1019',
    long: '-60.025',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
};

/** #8 — Porto Alegre: ζ = 5.076, ±0.087, IMBITUBA. */
export const HGEO2025_PORTO_ALEGRE: HgeoFixture2025 = {
  ponto: 'Porto Alegre',
  lat: -30.0346,
  lon: -51.2177,
  capturedAt,
  response: {
    fator_conversao: 5.076,
    incerteza: 0.087,
    lat: '-30.0346',
    long: '-51.2177',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
};

/** #9 — Fernando de Noronha: fora_grid, mesmo dentro do bbox de validação do app. */
export const HGEO2025_FERNANDO_NORONHA: HgeoFixture2025 = {
  ponto: 'Fernando de Noronha',
  lat: -3.8576,
  lon: -32.4297,
  capturedAt,
  response: {
    fator_conversao: 'fora_grid',
    incerteza: 'fora_grid',
    lat: '-3.8576',
    long: '-32.4297',
    modelo: 'fora_grid',
  },
  nota: 'bbox do app não garante cobertura: coordenada válida pode estar fora da grade.',
};

/** #10 — Belém (Ver-o-Peso): ζ = -25.733, ±0.083, IMBITUBA (NÃO Santana). */
export const HGEO2025_BELEM: HgeoFixture2025 = {
  ponto: 'Belém (Ver-o-Peso)',
  lat: -1.4558,
  lon: -48.4902,
  capturedAt,
  response: {
    fator_conversao: -25.733,
    incerteza: 0.083,
    lat: '-1.4558',
    long: '-48.4902',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
  nota: 'Norte do país, mas IMBITUBA: DVB nunca pode ser inferido por região.',
};

/** #11 — Boa Vista: ζ = -15.962, ±0.076, IMBITUBA. */
export const HGEO2025_BOA_VISTA: HgeoFixture2025 = {
  ponto: 'Boa Vista',
  lat: 2.8235,
  lon: -60.6758,
  capturedAt,
  response: {
    fator_conversao: -15.962,
    incerteza: 0.076,
    lat: '2.8235',
    long: '-60.6758',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
};

/** #12 — Pico da Neblina: ζ = 3.810, ±0.101, IMBITUBA. */
export const HGEO2025_PICO_DA_NEBLINA: HgeoFixture2025 = {
  ponto: 'Pico da Neblina',
  lat: -0.6814,
  lon: -66.844,
  capturedAt,
  response: {
    fator_conversao: 3.81,
    incerteza: 0.101,
    lat: '-0.6814',
    long: '-66.844',
    modelo: 'hgeoHNOR2025_IMBITUBA',
  },
};

/** As 12 capturas da seção 1.3, na mesma ordem do plano. */
export const HGEO2025_FIXTURES: readonly HgeoFixture2025[] = [
  HGEO2025_SAO_PAULO,
  HGEO2025_MACAPA,
  HGEO2025_RS_SUL,
  HGEO2025_OCEANO,
  HGEO2025_ACRE_OESTE,
  HGEO2025_MANAUS_TEATRO,
  HGEO2025_MANAUS_CENTRO,
  HGEO2025_PORTO_ALEGRE,
  HGEO2025_FERNANDO_NORONHA,
  HGEO2025_BELEM,
  HGEO2025_BOA_VISTA,
  HGEO2025_PICO_DA_NEBLINA,
];

/** Capturas com valor numérico (cobertura confirmada). */
export const HGEO2025_NA_GRADE_FIXTURES: readonly HgeoFixture2025[] = HGEO2025_FIXTURES.filter(
  (f) => f.response.modelo !== 'fora_grid'
);

/** Capturas fora da grade (resposta válida de cobertura, não erro de rede). */
export const HGEO2025_FORA_GRID_FIXTURES: readonly HgeoFixture2025[] = HGEO2025_FIXTURES.filter(
  (f) => f.response.modelo === 'fora_grid'
);
