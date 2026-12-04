/**
 * Catálogo de modelos geoidais avaliados para o app (S1 do deepwork
 * `geoides-abertos-multimodelo`).
 *
 * A regra central é verificável em código: nenhum modelo pode ser `shipped`
 * sem `license.redistribution === 'verified'` — exceto quando a pendência está
 * declarada em `actionRequired`. O tri-estado existe porque um booleano
 * (`redistributable: true|false`) mentiria sobre o que foi efetivamente lido:
 * `unverified` significa "a fonte existe, a cláusula de permissão não foi
 * transcrita".
 *
 * Este arquivo é a fonte única do catálogo: `scripts/geoid/check-catalog.mjs`
 * e `src/lib/__tests__/geoidCatalog.test.ts` importam daqui. Não duplique a
 * tabela em outro lugar.
 */

/** Situação da leitura da licença de redistribuição. */
export type LicenseState = 'verified' | 'unverified' | 'prohibited';

/** Estágio do modelo no produto. */
export type GeoidStatus = 'shipped' | 'candidate' | 'watchlist' | 'rejected';

/** Grandeza que o modelo entrega: anomalia de altura (ζ), ondulação (N) ou separação (S). */
export type GeoidQuantity = 'ζ' | 'N' | 'S';

/**
 * Altura resultante da conversão `H = h − grandeza`.
 *
 * `local-datum` existe para modelos que entregam **separação para um datum
 * vertical local** (ex.: AUSGeoid2020 → AHD). Chamar isso de `orthometric`
 * misturaria a semântica de um geoide global (EGM2008/GEOID18) com a de um
 * datum regional; a grandeza (`S`) e o `datum` carregam a distinção.
 */
export type GeoidHeightType = 'normal' | 'orthometric' | 'local-datum';

export interface GeoidLicense {
  /** Identificador do instrumento (SPDX quando existir; nome do termo quando não). */
  id: string;
  /** URL oficial do texto da licença/termo lido. */
  url: string;
  /** Texto literal transcrito da fonte oficial, quando lido nesta sessão. */
  text?: string;
  redistribution: LicenseState;
  /** Atribuição exigida pela licença, quando houver. */
  attribution?: string;
  /** Ressalva sobre o que foi (ou não) lido. */
  note?: string;
}

/** Entrada viável (embarcada, candidata ou em observação). */
export interface GeoidCatalogEntry {
  id: string;
  /**
   * Id curto gravado no descritor GEO1 (`char[16]`: ≤15 bytes ASCII + NUL).
   * É a chave estável do binário, não o nome de exibição; nomes oficiais mais
   * longos ficam em `name`/`title` e na string table. Único no catálogo.
   */
  binaryId: string;
  name: string;
  provider: string;
  quantity: GeoidQuantity;
  heightType: GeoidHeightType;
  datum: string;
  /** Resolução nativa do produto oficial. */
  resolutionNative: string;
  /** Resolução efetivamente embarcada; ausente enquanto não embarcado. */
  resolutionShipped?: string;
  coverage: string;
  format: string;
  estimatedSize: string;
  /**
   * Tamanho do artefato GEO1 já construído para o modelo candidato/embarcado.
   * Ausente enquanto nenhum artefato existe; `estimatedSize` continua sendo a
   * estimativa textual de due diligence.
   */
  bytes?: number;
  /**
   * Nível de verificação executado no artefato embarcado/candidato:
   * `fidelity-only` (G1 contra a fonte, sem oráculo independente) ou `parity`
   * (G1 + G2 contra uma autoridade externa). Ausente quando não há artefato.
   */
  verification?: 'fidelity-only' | 'parity';
  url: string;
  /** Data do modelo (ISO quando conhecida), não a data de download. */
  modelDate: string;
  license: GeoidLicense;
  /** Oráculo independente usado no gate de paridade. */
  parityOracle: string;
  status: Exclude<GeoidStatus, 'rejected'>;
  note?: string;
  /** Pendência explícita que autoriza um `shipped` com licença `unverified`. */
  actionRequired?: string;
}

/** Entrada rejeitada: só identidade, motivo e fonte. */
export interface RejectedGeoidEntry {
  id: string;
  name: string;
  provider: string;
  status: 'rejected';
  rejectedReason: string;
  rejectedSourceUrl: string;
}

export type AnyGeoidEntry = GeoidCatalogEntry | RejectedGeoidEntry;

export type GeoidViolationCode =
  | 'duplicate-id'
  | 'duplicate-binary-id'
  | 'binary-id-invalid'
  | 'shipped-unverified-without-action'
  | 'license-url-not-https'
  | 'rejected-missing-reason'
  | 'rejected-missing-source'
  | 'rejected-source-not-https'
  | 'missing-quantity'
  | 'missing-height-type'
  | 'bytes-invalid';

export interface GeoidCatalogViolation {
  id: string;
  code: GeoidViolationCode;
  message: string;
}

/** URL oficial do diretório hgeoHNOR2025 no FTP do IBGE. */
const IBGE_HGEOHNOR2025_URL =
  'https://geoftp.ibge.gov.br/modelos_digitais_de_superficie/modelo_de_ondulacao_geoidal/hgeoHNOR2025/';

export const GEOID_CATALOG = [
  {
    id: 'ibge-hgeohnor2025',
    binaryId: 'hgeohnor2025',
    name: 'hgeoHNOR2025',
    provider: 'IBGE — Instituto Brasileiro de Geografia e Estatística',
    quantity: 'ζ',
    heightType: 'normal',
    datum: 'REALT-2018 (DVB-I Imbituba / DVB-S Santana)',
    resolutionNative: '5′ (IMBI5) e 2′ (SANT2)',
    resolutionShipped: '5′ (IMBI5) e 2′ (SANT2) — grade HG25 v1',
    coverage: 'Brasil — polígono oficial do IBGE (não o bbox do app)',
    format: 'API JSON (consulta) + grade binária HG25 (.bin)',
    estimatedSize: '1.349.568 B (HG25 v1, duas grades)',
    url: IBGE_HGEOHNOR2025_URL,
    modelDate: '2026-11-30',
    license: {
      id: 'IBGE-PUBLIC-FILES',
      url: IBGE_HGEOHNOR2025_URL,
      text: 'Todos os arquivos aqui disponíveis são públicos',
      redistribution: 'unverified',
      note: 'declaração de publicidade dos arquivos não equivale a licença de redistribuição de obra derivada; consultar o IBGE antes de tratar como verificado',
    },
    parityOracle: 'API oficial hgeoHNOR × grade HG25 (263.088 nós) + 127 fixtures de paridade',
    status: 'shipped',
    note: 'Modelo oficial do Brasil, já em produção via API e grade local.',
    actionRequired:
      'Consultar o IBGE sobre licença de redistribuição de obra derivada; consulta formal de 2026-12-03 versionada em docs/geoides/CONSULTA-IBGE.md, aguardando resposta — enquanto isso a redistribuição permanece unverified.',
  },
  {
    id: 'egm2008',
    binaryId: 'egm2008',
    name: 'EGM2008',
    provider: 'NGA — National Geospatial-Intelligence Agency (EUA)',
    quantity: 'N',
    heightType: 'orthometric',
    datum: 'WGS 84 (global)',
    resolutionNative: '5′ (egm2008-5.pgm oficial)',
    resolutionShipped: '10′ reamostrada (egm2008-10.bin)',
    coverage: 'Global',
    format: 'PGM oficial NGA → .bin GE1A (int16 cm, 10′)',
    estimatedSize: '4.672.096 B (egm2008-10.bin)',
    url: 'https://earth-info.nga.mil/',
    modelDate: '2008',
    license: {
      id: 'NGA-EGM2008',
      url: 'https://earth-info.nga.mil/',
      redistribution: 'unverified',
      note: 'texto oficial da NGA não foi transcrito nesta sessão; verificar antes de tratar como verificado',
    },
    parityOracle: 'GeoidEval (GeographicLib) com egm2008-5.pgm oficial — tolerância 0,3 m pela reamostragem 10′',
    status: 'shipped',
    note: 'Grade global já embarcada em public/geoid/egm2008-10.bin e selecionável na consulta de ondulação.',
    actionRequired: 'Transcrever o termo de uso da NGA para o binário embarcado; hoje a redistribuição é unverified.',
  },
  {
    id: 'au-ausgeoid2020',
    binaryId: 'ausgeoid2020',
    name: 'AUSGeoid2020',
    provider: 'Geoscience Australia',
    quantity: 'S',
    heightType: 'local-datum',
    datum: 'AHD (GDA2020)',
    resolutionNative: '1′ (3180×4860)',
    resolutionShipped: '4′ (1215×795, média 4×4)',
    coverage: '93°E–173.983°E, 8°S–60.983°S; onshore (2.852.944 nós 1′ válidos)',
    format: 'NTv2/GSB oficial (oeste-positivo, unidade metre, registro END) → GEO1 int16 cm com máscara offshore',
    estimatedSize: '2.053.413 B (candidato GEO1 4′, 965.925 nós, 179.586 válidos)',
    bytes: 2053413,
    url: 'https://www.ga.gov.au/scientific-topics/positioning-navigation/geodesy/ahdgm/ausgeoid2020',
    modelDate: '2018-02-01',
    license: {
      id: 'CC-BY-4.0',
      url: 'https://www.ga.gov.au/copyright',
      text: 'All material on this website is licensed under the Creative Commons Attribution 4.0 International Licence',
      redistribution: 'verified',
      attribution: '© Commonwealth of Australia (Geoscience Australia) 2026',
      note: 'texto lido na página de copyright da GA (2026-12-03); CC BY 4.0 exige atribuição',
    },
    parityOracle:
      'sem oráculo independente confirmado — o serviço AUSGeoid da GA não foi exercitado; gate G1 de fidelidade contra a fonte 4′ decimada, G2 não executado',
    status: 'candidate',
    verification: 'fidelity-only',
    note:
      'Candidato gerado em S8b: separação para o AHD (não ondulação geoidal), G1 max 0,477 cm / P95 0,386 cm em 650 pontos, ' +
      'máscara onshore/offshore conferida (0 divergências em 965.925 nós) — não entra em includeAssets, não é precacheado nem referenciado pela UI.',
  },
  {
    id: 'nrcan-cgg2013a',
    binaryId: 'cgg2013a',
    name: 'CGG2013a',
    provider: 'Natural Resources Canada (NRCan)',
    quantity: 'N',
    heightType: 'orthometric',
    datum: 'CGVD2013 (NAD83(CSRS))',
    resolutionNative: '2′ — VERIFICAR na documentação oficial',
    coverage: 'Canadá — VERIFICAR máscara oficial',
    format: 'Grade oficial — VERIFICAR layout',
    estimatedSize: 'a medir — VERIFICAR',
    url: 'https://natural-resources.canada.ca/',
    modelDate: '2013 — VERIFICAR versão "a"',
    license: {
      id: 'OGL-CANADA',
      url: 'https://open.canada.ca/en/open-government-licence-canada',
      redistribution: 'unverified',
      note: 'transcrever cláusula de permissão antes de embarcar',
    },
    parityOracle: 'VERIFICAR oráculo independente (calculadora oficial do NRCan para CGVD2013)',
    status: 'candidate',
  },
  {
    id: 'ngs-geoid18',
    binaryId: 'geoid18',
    name: 'GEOID18',
    provider: 'NOAA / National Geodetic Survey (NGS)',
    quantity: 'N',
    heightType: 'orthometric',
    datum: 'NAD83(2011)/NAVD88',
    resolutionNative: '1′ (g2018u0.bin, 2041×4201, IKIND=1)',
    resolutionShipped: '2′ — derivada de 1′ por média de 4 vizinhos (candidato GEO1)',
    coverage: 'EUA — CONUS (g2018u0.bin); Alasca, Havaí e PR/USVI são grades separadas, não embarcadas',
    format: 'NGS bin LE (header 44 B) → GEO1 int16 cm com máscara',
    estimatedSize: '4.559.253 B (candidato GEO1 2′ com máscara, 2.145.121 nós)',
    bytes: 4559253,
    url: 'https://www.ngs.noaa.gov/GEOID/GEOID18/',
    modelDate: '2019-11-25',
    license: {
      id: 'US-GOV-PUBLIC',
      url: 'https://oceanservice.noaa.gov/disclaimer.html',
      text:
        'Information presented on this website is considered public information and may be distributed or copied, ' +
        'unless specifically noted otherwise.',
      redistribution: 'verified',
      attribution: 'NOAA / National Geodetic Survey (NGS)',
      note: 'frase lida na página de disclaimer do NOAA/NOS (órgão pai do NGS); cobre redistribuição e cópia do binário',
    },
    parityOracle:
      'sem oráculo independente confirmado — a API do NGS não foi validada em 2026-12-03; gate G2 não executado',
    status: 'candidate',
    note:
      'Candidato gerado em S7: fidelity-only (G1) contra a fonte 2′ decimada, sem selo "oficial" — ' +
      'não entra em includeAssets, não é precacheado e não é referenciado pela UI.',
  },
  {
    id: 'linz-nzgeoid2016',
    binaryId: 'nzgeoid2016',
    name: 'NZGeoid2016',
    provider: 'Toitū Te Whenua — Land Information New Zealand (LINZ)',
    quantity: 'ζ',
    heightType: 'normal',
    datum: 'NZVD2016',
    resolutionNative: '1′ (1801×2101, header em arcmin)',
    resolutionShipped: '2′ — média 2×2 (901×1051) no candidato GEO1',
    coverage: '160°E–190°E, 25°S–60°S — retângulo oficial; cruza o antimeridiano',
    format: 'LINZ ASCII `.sid` → GEO1 int16 cm (orientation 0, lon 160→190)',
    estimatedSize: '1.894.598 B (candidato GEO1 2′, 946.951 nós)',
    bytes: 1894598,
    url: 'https://www.linz.govt.nz/sites/default/files/nzgeoid2016_sid_0.zip',
    modelDate: '2016',
    license: {
      id: 'CC-BY-4.0',
      url: 'https://www.linz.govt.nz/products-services/data/licensing-and-using-data',
      text:
        'You can use, remix, distribute, and build on Toitū Te Whenua data, even commercially, as much as you like ' +
        'via our open Creative Commons license – as long as you credit us as the original source.',
      redistribution: 'verified',
      attribution: '© Toitū Te Whenua Land Information New Zealand (LINZ)',
      note: 'frase de licenciamento lida no snapshot oficial da LINZ (2026-12-03); CC BY 4.0 exige atribuição',
    },
    parityOracle:
      'sem oráculo independente confirmado — conversor da LINZ não foi exercitado; gate G1 de fidelidade contra a fonte decimada, G2 não executado',
    status: 'candidate',
    verification: 'fidelity-only',
    note:
      'Candidato gerado em S8a: G1 contra a fonte 2′ decimada (max 0,492 cm, P95 0,368 cm), ' +
      'antimeridiano provado em 20 pontos — não entra em includeAssets, não é precacheado nem referenciado pela UI. ' +
      'NZVD2016 é normalmente descrito como normal-ortométrico; o app trata ζ como altura normal (H = h − ζ).',
  },
  {
    id: 'ngs-napgd2022',
    binaryId: 'napgd2022',
    name: 'GEOID2022 (NAPGD2022)',
    provider: 'NOAA / National Geodetic Survey (NGS)',
    quantity: 'N',
    heightType: 'orthometric',
    datum: 'NAPGD2022',
    resolutionNative: '1′ — VERIFICAR na documentação oficial',
    coverage: 'EUA — VERIFICAR cobertura da versão beta',
    format: 'Grade oficial NGS — VERIFICAR layout',
    estimatedSize: 'a medir — VERIFICAR',
    url: 'https://www.ngs.noaa.gov/NAPGD2022/',
    modelDate: '2022 (beta até 2027)',
    license: {
      id: 'NGS-NAPGD2022-TERMS',
      url: 'https://www.ngs.noaa.gov/NAPGD2022/',
      redistribution: 'unverified',
      note: 'não foi possível ler o texto oficial nesta sessão; verificar antes de embarcar',
    },
    parityOracle: 'VERIFICAR oráculo independente (NGS)',
    status: 'watchlist',
    note: 'Substituto do NAVD 88 ainda em beta até 2027; observar sem embarcar.',
  },
] as const satisfies readonly GeoidCatalogEntry[];

export const REJECTED_GEOIDS = [
  {
    id: 'gsi-japan-geoid',
    name: 'GSI geoid (Japão)',
    provider: 'Geospatial Information Authority of Japan (GSI)',
    status: 'rejected',
    rejectedReason: 'conversão e distribuição exigem aprovação sob a 測量法 (Survey Act)',
    rejectedSourceUrl: 'https://www.gsi.go.jp/ENGLISH/',
  },
  {
    id: 'egm2020',
    name: 'EGM2020',
    provider: 'NGA (EUA)',
    status: 'rejected',
    rejectedReason: 'sem download público',
    rejectedSourceUrl: 'https://earth-info.nga.mil/',
  },
  {
    id: 'xgm2020',
    name: 'XGM2020',
    provider: 'GFZ German Research Centre for Geosciences',
    status: 'rejected',
    rejectedReason: 'coeficientes não distribuídos',
    rejectedSourceUrl: 'https://www.gfz.de/',
  },
  {
    id: 'osgm15-uk',
    name: 'OSGM15',
    provider: 'Ordnance Survey (Reino Unido)',
    status: 'rejected',
    rejectedReason: 'licença restritiva',
    rejectedSourceUrl: 'https://www.ordnancesurvey.co.uk/',
  },
  {
    id: 'trimble-geoid',
    name: 'Trimble geoid models',
    provider: 'Trimble',
    status: 'rejected',
    rejectedReason: 'EULA por dispositivo',
    rejectedSourceUrl: 'https://www.trimble.com/',
  },
  {
    id: 'leica-geoid',
    name: 'Leica geoid models',
    provider: 'Leica Geosystems',
    status: 'rejected',
    rejectedReason: 'EULA por dispositivo',
    rejectedSourceUrl: 'https://leica-geosystems.com/',
  },
  {
    id: 'carlson-geoid',
    name: 'Carlson geoid models',
    provider: 'Carlson Software',
    status: 'rejected',
    rejectedReason: 'EULA por dispositivo',
    rejectedSourceUrl: 'https://www.carlsonsw.com/',
  },
] as const satisfies readonly RejectedGeoidEntry[];

export const SHIPPED_MODELS = GEOID_CATALOG.filter((entry) => entry.status === 'shipped');
export const CANDIDATES = GEOID_CATALOG.filter((entry) => entry.status === 'candidate');
export const WATCHLIST = GEOID_CATALOG.filter((entry) => entry.status === 'watchlist');
export const REJECTED = REJECTED_GEOIDS;

export const ALL_GEOID_ENTRIES: readonly AnyGeoidEntry[] = [...GEOID_CATALOG, ...REJECTED_GEOIDS];

function isRejected(entry: AnyGeoidEntry): entry is RejectedGeoidEntry {
  return entry.status === 'rejected';
}

function isBlank(value: string | undefined): boolean {
  return typeof value !== 'string' || value.trim() === '';
}

/**
 * Aplica as invariantes do catálogo e devolve todas as violações encontradas
 * (vazio = catálogo íntegro). Usado pelo teste e pelo `check:geoid`.
 */
export function findCatalogViolations(entries: readonly AnyGeoidEntry[]): GeoidCatalogViolation[] {
  const violations: GeoidCatalogViolation[] = [];
  const seen = new Set<string>();
  const seenBinaryIds = new Set<string>();

  for (const entry of entries) {
    if (seen.has(entry.id)) {
      violations.push({
        id: entry.id,
        code: 'duplicate-id',
        message: `id "${entry.id}" aparece mais de uma vez no catálogo`,
      });
    }
    seen.add(entry.id);

    if (isRejected(entry)) {
      if (isBlank(entry.rejectedReason)) {
        violations.push({
          id: entry.id,
          code: 'rejected-missing-reason',
          message: 'entrada rejected sem rejectedReason',
        });
      }
      if (isBlank(entry.rejectedSourceUrl)) {
        violations.push({
          id: entry.id,
          code: 'rejected-missing-source',
          message: 'entrada rejected sem rejectedSourceUrl',
        });
      } else if (!entry.rejectedSourceUrl.startsWith('https://')) {
        violations.push({
          id: entry.id,
          code: 'rejected-source-not-https',
          message: `rejectedSourceUrl não é https:// (${entry.rejectedSourceUrl})`,
        });
      }
      continue;
    }

    if (!entry.license.url.startsWith('https://')) {
      violations.push({
        id: entry.id,
        code: 'license-url-not-https',
        message: `license.url não é https:// (${entry.license.url})`,
      });
    }

    const binaryId = entry.binaryId;
    if (typeof binaryId !== 'string' || !/^[ -~]{1,15}$/.test(binaryId)) {
      violations.push({
        id: entry.id,
        code: 'binary-id-invalid',
        message: `binaryId "${String(binaryId)}" deve ter 1..15 bytes ASCII imprimíveis (char[16])`,
      });
    } else if (seenBinaryIds.has(binaryId)) {
      violations.push({
        id: entry.id,
        code: 'duplicate-binary-id',
        message: `binaryId "${binaryId}" aparece mais de uma vez no catálogo`,
      });
    } else {
      seenBinaryIds.add(binaryId);
    }

    if (isBlank(entry.quantity)) {
      violations.push({ id: entry.id, code: 'missing-quantity', message: 'quantity ausente' });
    }

    if (isBlank(entry.heightType)) {
      violations.push({ id: entry.id, code: 'missing-height-type', message: 'heightType ausente' });
    }

    if (entry.bytes !== undefined && (!Number.isInteger(entry.bytes) || entry.bytes <= 0)) {
      violations.push({
        id: entry.id,
        code: 'bytes-invalid',
        message: `bytes="${String(entry.bytes)}" deve ser inteiro positivo quando declarado`,
      });
    }

    if (entry.status === 'shipped' && entry.license.redistribution !== 'verified' && isBlank(entry.actionRequired)) {
      violations.push({
        id: entry.id,
        code: 'shipped-unverified-without-action',
        message: 'modelo shipped com redistribuição não verificada e sem actionRequired',
      });
    }
  }

  return violations;
}
