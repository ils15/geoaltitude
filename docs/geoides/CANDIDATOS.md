# Catálogo de geoides candidatos

> Escopo: etapa **S1** do deepwork `geoides-abertos-multimodelo`. Este documento é a ficha de
> due diligence de licença e de produto de cada modelo geoidal avaliado. A fonte executável é
> [`src/lib/geoidCatalog.ts`](../../src/lib/geoidCatalog.ts); divergência entre os dois é bug.
>
> Levantamento em **2026-12-03**. Fatos de licença marcados como verificados foram lidos na fonte
> oficial nesta sessão. Onde não houve leitura, o campo está marcado **VERIFICAR** — nenhum campo
> técnico não reconfirmado deve ser tratado como contrato. A etapa **S7** gerou o primeiro candidato
> real (GEOID18 CONUS) em `public/geoid/candidates/`; ele não é precacheado nem referenciado pela UI.

## Como ler `redistribution`

| Estado       | Significado                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| `verified`   | O texto da licença foi lido na fonte oficial e permite redistribuir o modelo (com ou sem atribuição).             |
| `unverified` | A fonte existe (ou deveria existir), mas a cláusula de permissão **não** foi lida/transcrita. Não embarcar assim. |
| `prohibited` | A licença lida proíbe redistribuição.                                                                             |

Um booleano mentiria: `unverified` não é "livre" nem "proibido", é "não sabemos ainda". O teste
[`geoidCatalog.test.ts`](../../src/lib/__tests__/geoidCatalog.test.ts) e o CLI
[`check-catalog.mjs`](../../scripts/geoid/check-catalog.mjs) recusam `status: 'shipped'` com
`redistribution !== 'verified'` **sem** `actionRequired` declarado.

`status` possível: `shipped` (em produção), `candidate` (viável, ainda não embarcado),
`watchlist` (observar, não embarcar) e `rejected` (descartado com motivo e fonte).

## Resumo

| id                  | modelo                | provedor             | grandeza | altura      | resolução nativa → embarcada | status      | licença               | redistribuição |
| ------------------- | --------------------- | -------------------- | -------- | ----------- | ---------------------------- | ----------- | --------------------- | -------------- |
| `ibge-hgeohnor2025` | hgeoHNOR2025          | IBGE                 | ζ        | normal      | 5′/2′ → 5′/2′ (HG25 v1)      | `shipped`   | `IBGE-PUBLIC-FILES`   | `unverified`   |
| `egm2008`           | EGM2008               | NGA (EUA)            | N        | ortométrica | 5′ → 10′                     | `shipped`   | `NGA-EGM2008`         | `unverified`   |
| `ga-ausgeoid2020`   | AUSGeoid2020          | Geoscience Australia | ζ        | ortométrica | 1′ → —                       | `candidate` | `CC-BY-4.0`           | `verified`     |
| `nrcan-cgg2013a`    | CGG2013a              | NRCan                | N        | ortométrica | 2′ → —                       | `candidate` | `OGL-CANADA`          | `unverified`   |
| `ngs-geoid18`       | GEOID18               | NOAA/NGS             | N        | ortométrica | 1′ → 2′ (candidato)          | `candidate` | `US-GOV-PUBLIC`       | `verified`     |
| `linz-nzgeoid2016`  | NZGeoid2016           | LINZ                 | ζ        | normal      | 1′ → 2′ (candidato)          | `candidate` | `CC-BY-4.0`           | `verified`     |
| `ngs-napgd2022`     | GEOID2022 (NAPGD2022) | NOAA/NGS             | N        | ortométrica | 1′ → —                       | `watchlist` | `NGS-NAPGD2022-TERMS` | `unverified`   |

> **Fora desta ficha:** o EGM96 já embarcado via `egm96-universal` (NGA, 15′) não foi incluído
> porque o termo da NGA não foi relido nesta sessão; entra aqui quando houver transcrição.

---

## 1. `ibge-hgeohnor2025` — hgeoHNOR2025

| Campo                            | Valor                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **id**                           | `ibge-hgeohnor2025`                                                                                                                                    |
| **nome**                         | hgeoHNOR2025                                                                                                                                           |
| **provedor**                     | IBGE — Instituto Brasileiro de Geografia e Estatística                                                                                                 |
| **grandeza**                     | ζ — anomalia de altura do quase-geoide                                                                                                                 |
| **altura resultante**            | normal (REALT-2018)                                                                                                                                    |
| **datum**                        | vertical REALT-2018 — DVB-I (Imbituba) / DVB-S (Santana), decidido pelo campo `modelo`; entrada em SIRGAS2000                                          |
| **resolução nativa → embarcada** | 5′ (IMBI5) e 2′ (SANT2) → 5′/2′ na grade HG25 v1                                                                                                       |
| **cobertura**                    | Brasil — polígono oficial do IBGE (não o bbox do app)                                                                                                  |
| **formato**                      | API JSON (consulta) + grade binária HG25 (`.bin`)                                                                                                      |
| **tamanho estimado**             | 1.349.568 B (HG25 v1, duas grades)                                                                                                                     |
| **URL**                          | `https://geoftp.ibge.gov.br/modelos_digitais_de_superficie/modelo_de_ondulacao_geoidal/hgeoHNOR2025/`                                                  |
| **data do modelo**               | 2026-11-30                                                                                                                                             |
| **licença (id)**                 | `IBGE-PUBLIC-FILES`                                                                                                                                    |
| **licença (url)**                | `https://geoftp.ibge.gov.br/modelos_digitais_de_superficie/modelo_de_ondulacao_geoidal/hgeoHNOR2025/`                                                  |
| **licença (texto)**              | "Todos os arquivos aqui disponíveis são públicos"                                                                                                      |
| **licença (redistribution)**     | `unverified`                                                                                                                                           |
| **nota de licença**              | declaração de publicidade dos arquivos **não** equivale a licença de redistribuição de obra derivada; consultar o IBGE antes de tratar como verificado |
| **oráculo de paridade**          | API oficial hgeoHNOR × grade HG25: 263.088 nós com 0 diferenças + 127 fixtures de paridade                                                             |
| **status**                       | `shipped`                                                                                                                                              |
| **motivo**                       | modelo oficial do Brasil, já em produção via API e grade local                                                                                         |
| **actionRequired**               | consultar o IBGE sobre licença de redistribuição; consulta preparada em 2026-12-03 em `docs/geoides/CONSULTA-IBGE.md`, aguardando resposta             |

**A exceção declarada.** Este é o único caso aceito de `shipped` + `unverified`: a pendência está
nomeada em `actionRequired`. Remover o campo quebra o teste (`shipped-unverified-without-action`) e
o `check:geoid`. Publicidade de arquivo não é licença — a frase do IBGE diz que os arquivos são
acessíveis, não que uma obra derivada (a grade HG25) pode ser redistribuída. A consulta formal está em
`CONSULTA-IBGE.md` (em preparação, entra em commit próprio junto do ADR), com cinco perguntas
objetivas e o plano de ação para cada resposta.

## 2. `egm2008` — EGM2008

| Campo                            | Valor                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------ |
| **id**                           | `egm2008`                                                                                        |
| **nome**                         | EGM2008                                                                                          |
| **provedor**                     | NGA — National Geospatial-Intelligence Agency (EUA)                                              |
| **grandeza**                     | N — ondulação geoidal                                                                            |
| **altura resultante**            | ortométrica                                                                                      |
| **datum**                        | WGS 84 (global)                                                                                  |
| **resolução nativa → embarcada** | 5′ (`egm2008-5.pgm` oficial) → 10′ reamostrada (`egm2008-10.bin`)                                |
| **cobertura**                    | global                                                                                           |
| **formato**                      | PGM oficial NGA → `.bin` GE1A (int16 cm, 10′)                                                    |
| **tamanho estimado**             | 4.672.096 B (`public/geoid/egm2008-10.bin`)                                                      |
| **URL**                          | `https://earth-info.nga.mil/` — **VERIFICAR** link direto do produto                             |
| **data do modelo**               | 2008                                                                                             |
| **licença (id)**                 | `NGA-EGM2008`                                                                                    |
| **licença (url)**                | `https://earth-info.nga.mil/`                                                                    |
| **licença (texto)**              | não transcrito nesta sessão — **VERIFICAR**                                                      |
| **licença (redistribution)**     | `unverified`                                                                                     |
| **nota de licença**              | texto oficial da NGA não foi transcrito nesta sessão; verificar antes de tratar como verificado  |
| **oráculo de paridade**          | GeoidEval (GeographicLib) com `egm2008-5.pgm` oficial — tolerância 0,3 m pela reamostragem 10′   |
| **status**                       | `shipped`                                                                                        |
| **motivo**                       | grade global já embarcada e selecionável na consulta de ondulação                                |
| **actionRequired**               | transcrever o termo de uso da NGA para o binário embarcado; hoje a redistribuição é `unverified` |

## 3. `ga-ausgeoid2020` — AUSGeoid2020

| Campo                            | Valor                                                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **id**                           | `ga-ausgeoid2020`                                                                                                      |
| **nome**                         | AUSGeoid2020                                                                                                           |
| **provedor**                     | Geoscience Australia                                                                                                   |
| **grandeza**                     | ζ — quase-geoide (relação com AHD a confirmar — **VERIFICAR**)                                                         |
| **altura resultante**            | ortométrica (AHD)                                                                                                      |
| **datum**                        | AHD / GDA2020 — **VERIFICAR** detalhe da realização                                                                    |
| **resolução nativa → embarcada** | 1′ — **VERIFICAR** → não embarcado                                                                                     |
| **cobertura**                    | Austrália — **VERIFICAR** máscara oficial (offshore/ilhas)                                                             |
| **formato**                      | grade oficial — **VERIFICAR** layout                                                                                   |
| **tamanho estimado**             | a medir — **VERIFICAR**                                                                                                |
| **URL**                          | `https://www.ga.gov.au/` — **VERIFICAR** página direta do AUSGeoid2020                                                 |
| **data do modelo**               | **VERIFICAR** data de publicação                                                                                       |
| **licença (id)**                 | `CC-BY-4.0`                                                                                                            |
| **licença (url)**                | `https://www.ga.gov.au/copyright`                                                                                      |
| **licença (texto)**              | "All material on this website is licensed under the Creative Commons Attribution 4.0 International Licence"            |
| **licença (redistribution)**     | `verified`                                                                                                             |
| **atribuição exigida**           | "© Commonwealth of Australia (Geoscience Australia) 2026"                                                              |
| **oráculo de paridade**          | **VERIFICAR** oráculo independente (AUSGeoid computation service da GA)                                                |
| **status**                       | `candidate`                                                                                                            |
| **motivo**                       | único candidato com redistribuição verificada nesta sessão; licença CC-BY-4.0 permite redistribuir mediante atribuição |

## 4. `nrcan-cgg2013a` — CGG2013a

| Campo                            | Valor                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| **id**                           | `nrcan-cgg2013a`                                                                    |
| **nome**                         | CGG2013a                                                                            |
| **provedor**                     | Natural Resources Canada (NRCan)                                                    |
| **grandeza**                     | N — ondulação geoidal                                                               |
| **altura resultante**            | ortométrica (CGVD2013)                                                              |
| **datum**                        | CGVD2013 / NAD83(CSRS) — **VERIFICAR** realização                                   |
| **resolução nativa → embarcada** | 2′ — **VERIFICAR** → não embarcado                                                  |
| **cobertura**                    | Canadá — **VERIFICAR** máscara oficial                                              |
| **formato**                      | grade oficial — **VERIFICAR** layout                                                |
| **tamanho estimado**             | a medir — **VERIFICAR**                                                             |
| **URL**                          | `https://natural-resources.canada.ca/` — **VERIFICAR** página direta do CGG2013a    |
| **data do modelo**               | 2013 — **VERIFICAR** versão "a"                                                     |
| **licença (id)**                 | `OGL-CANADA`                                                                        |
| **licença (url)**                | `https://open.canada.ca/en/open-government-licence-canada`                          |
| **licença (texto)**              | página responde 200, mas a cláusula de permissão não foi transcrita — **VERIFICAR** |
| **licença (redistribution)**     | `unverified`                                                                        |
| **nota de licença**              | transcrever cláusula de permissão antes de embarcar                                 |
| **oráculo de paridade**          | **VERIFICAR** oráculo independente (calculadora oficial do NRCan para CGVD2013)     |
| **status**                       | `candidate`                                                                         |
| **motivo**                       | modelo oficial canadense, mas a permissão de redistribuição ainda não foi lida      |

## 5. `ngs-geoid18` — GEOID18

| Campo                            | Valor                                                                                                                                           |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **id**                           | `ngs-geoid18`                                                                                                                                   |
| **nome**                         | GEOID18 (CONUS)                                                                                                                                 |
| **provedor**                     | NOAA / National Geodetic Survey (NGS)                                                                                                           |
| **grandeza**                     | N — ondulação geoidal                                                                                                                           |
| **altura resultante**            | ortométrica (NAVD 88)                                                                                                                           |
| **datum**                        | NAVD88 / NAD83(2011)                                                                                                                            |
| **resolução nativa → embarcada** | 1′ (`g2018u0.bin`, 2041×4201, IKIND=1) → **2′** derivada por média de 4 vizinhos no candidato GEO1                                              |
| **cobertura**                    | EUA — **CONUS** (`g2018u0.bin`); Alasca, Havaí e PR/USVI são grades separadas e **não** estão embarcadas (`g2018p0.bin` é PR/USVI)              |
| **formato**                      | NGS bin LE (cabeçalho 44 B) → GEO1 `int16` cm com máscara (bitmap 100% válido nesta fonte)                                                      |
| **tamanho**                      | 4.559.253 B (`public/geoid/candidates/us-geoid18-2019.geo1`, 2.145.121 nós)                                                                     |
| **URL**                          | `https://www.ngs.noaa.gov/GEOID/GEOID18/`                                                                                                       |
| **fonte**                        | `https://www.ngs.noaa.gov/PC_PROD/GEOID18/Format_pc/g2018u0.bin` — 34.297.008 B, sha256 `66cf840f…dc91`                                         |
| **data do modelo**               | 2019-11-25 (`last-modified` da fonte)                                                                                                           |
| **licença (id)**                 | `US-GOV-PUBLIC`                                                                                                                                 |
| **licença (url)**                | `https://oceanservice.noaa.gov/disclaimer.html` (NOAA/NOS)                                                                                      |
| **licença (texto)**              | "Information presented on this website is considered public information and may be distributed or copied, unless specifically noted otherwise." |
| **licença (redistribution)**     | `verified`                                                                                                                                      |
| **atribuição**                   | NOAA / National Geodetic Survey (NGS)                                                                                                           |
| **oráculo de paridade (G2)**     | **não há** — a API do NGS não foi confirmada; `verification: 'fidelity-only'`, sem selo "oficial"                                               |
| **status**                       | `candidate`                                                                                                                                     |
| **motivo**                       | fonte aberta e reconhecida pelo adapter `ngs-bin` desde S6; candidato publicado para o gate G1, fora do precache e da UI                        |

**Gate G1 (fidelidade), medido em 2026-12-03.** O `.geo1` foi comparado com a grade-fonte 2′
decimada em **540 pontos** (520 pseudoaleatórios com semente `20191125` + 20 nós exatos) e, com a
fonte em cache, nos **2.145.121 nós**:

| métrica                    | resultado     | teto |
| -------------------------- | ------------- | ---- |
| `max │Δ│` (quantização cm) | **0,5001 cm** | 1,0  |
| `P95 │Δ│`                  | **0,475 cm**  | 0,6  |

O erro é só o da quantização `int16` (`round(N/0,01 m)` → ±0,5 cm); a média 2×2 desloca o valor
para o centro da célula a NE (+30″), com viés medido de `max 29,63 cm` / `P95 1,20 cm` em relevo
forte. Esse viés está no manifesto (`gate.smoothingMaxCm`) e **não** é diluído no G1 — quem usar o
candidato deve saber que ele é uma versão 2′ suavizada, não o nó 1′ oficial.

**Sem selo "oficial".** Não há oráculo independente confirmado para G2: o manifesto declara
`verification: 'fidelity-only'` e `gateG2.status: 'not-run'`. O modelo continua `candidate` — não
entra em `includeAssets`, não é precacheado e não é referenciado pela UI. Reprodução:
`node scripts/build-geoid-grid.mjs --build us-geoid18 --write`.

## 6. `linz-nzgeoid2016` — NZGeoid2016

| Campo                            | Valor                                                                                                                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **id**                           | `linz-nzgeoid2016`                                                                                                                                                                                   |
| **nome**                         | NZGeoid2016                                                                                                                                                                                          |
| **provedor**                     | Toitū Te Whenua — Land Information New Zealand (LINZ)                                                                                                                                                |
| **grandeza**                     | ζ — quase-geoide                                                                                                                                                                                     |
| **altura resultante**            | normal (`H = h − ζ`); NZVD2016 é descrito pela LINZ como normal-ortométrico                                                                                                                          |
| **datum**                        | NZVD2016                                                                                                                                                                                             |
| **resolução nativa → embarcada** | 1′ (1801×2101, header em arcmin) → 2′ (901×1051, média 2×2) no candidato GEO1                                                                                                                        |
| **cobertura**                    | 160°E–190°E, 25°S–60°S — retângulo oficial; **cruza o antimeridiano**                                                                                                                                |
| **formato**                      | ASCII LINZ `.sid` (`nrows ncols lat0 lon0 dlat dlon`) → GEO1 int16 cm, orientation 0                                                                                                                 |
| **tamanho**                      | 1.894.598 B (candidato GEO1 2′, 946.951 nós); fonte `.sid` 38.219.332 B                                                                                                                              |
| **URL**                          | `https://www.linz.govt.nz/sites/default/files/nzgeoid2016_sid_0.zip`                                                                                                                                 |
| **data do modelo**               | 2016                                                                                                                                                                                                 |
| **licença (id)**                 | `CC-BY-4.0`                                                                                                                                                                                          |
| **licença (url)**                | `https://www.linz.govt.nz/products-services/data/licensing-and-using-data`                                                                                                                           |
| **licença (texto)**              | "You can use, remix, distribute, and build on Toitū Te Whenua data, even commercially, as much as you like via our open Creative Commons license – as long as you credit us as the original source." |
| **licença (redistribution)**     | `verified`                                                                                                                                                                                           |
| **atribuição**                   | © Toitū Te Whenua Land Information New Zealand (LINZ)                                                                                                                                                |
| **oráculo de paridade**          | nenhum — conversor da LINZ não foi exercitado; **G1 fidelity-only**, G2 não executado                                                                                                                |
| **status**                       | `candidate`                                                                                                                                                                                          |
| **verificação**                  | `fidelity-only`                                                                                                                                                                                      |
| **motivo**                       | modelo oficial neozelandês, licença aberta; candidato fora do precache e da UI até o gate de integração                                                                                              |

**Antimeridiano e G1.** O arquivo oficial cobre 160°E–190°E: a coluna de 180° é uma só e
`-180°` consulta o mesmo nó. O adapter preserva `row 0 = norte`; o build inverte as linhas para
`orientation 0` (row 0 = sul, `lat0 = -60`) e mantém a longitude **leste contínua** 160→190. O
leitor GEO1 enrola a consulta quando a borda leste passa de 180°, então 179,9°E e 179,9°W caem
em colunas distintas (sem espelhamento). O G1 compara o `.geo1` com a **fonte decimada 2′**:

| gate                               | amostras | max \|Δ\| |      P95 | observação                                             |
| ---------------------------------- | -------: | --------: | -------: | ------------------------------------------------------ |
| aleatórios (seed `0x4e5a32303136`) |      600 |  0,492 cm | 0,368 cm | teto 1,0 / 0,6 cm                                      |
| nós exatos                         |       30 |  0,492 cm |        — | inclui 180° e 179,966°W                                |
| antimeridiano                      |       20 |  0,492 cm |        — | separação mínima entre lados 11,0 cm; 180°/-180° Δ = 0 |

A decimação 2×2 tem viés de meia célula em relação ao arquivo de 1′ original (max 21,28 cm,
P95 7,26 cm em 600 pontos) — inerente à média de bloco ancorada no nó par e **fora do G1**, que é
contra a fonte decimada. Está registrado no manifesto (`gate.decimationMaxCm`).

## 7. `ngs-napgd2022` — GEOID2022 (NAPGD2022)

| Campo                            | Valor                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------ |
| **id**                           | `ngs-napgd2022`                                                                |
| **nome**                         | GEOID2022 (NAPGD2022)                                                          |
| **provedor**                     | NOAA / National Geodetic Survey (NGS)                                          |
| **grandeza**                     | N — ondulação geoidal                                                          |
| **altura resultante**            | ortométrica (NAPGD2022)                                                        |
| **datum**                        | NAPGD2022 — **VERIFICAR**                                                      |
| **resolução nativa → embarcada** | 1′ — **VERIFICAR** → não embarcado                                             |
| **cobertura**                    | EUA — **VERIFICAR** cobertura da versão beta                                   |
| **formato**                      | grade oficial NGS — **VERIFICAR** layout                                       |
| **tamanho estimado**             | a medir — **VERIFICAR**                                                        |
| **URL**                          | `https://www.ngs.noaa.gov/NAPGD2022/` — **VERIFICAR**                          |
| **data do modelo**               | 2022 (beta até 2027)                                                           |
| **licença (id)**                 | `NGS-NAPGD2022-TERMS`                                                          |
| **licença (url)**                | `https://www.ngs.noaa.gov/NAPGD2022/`                                          |
| **licença (texto)**              | não lido — **VERIFICAR**                                                       |
| **licença (redistribution)**     | `unverified`                                                                   |
| **nota de licença**              | não foi possível ler o texto oficial nesta sessão; verificar antes de embarcar |
| **oráculo de paridade**          | **VERIFICAR** oráculo independente (NGS)                                       |
| **status**                       | `watchlist`                                                                    |
| **motivo**                       | substituto do NAVD 88 ainda em beta até 2027; observar sem embarcar            |

---

## Rejeitados

Só identidade, motivo e fonte — sem ficha técnica, porque não entram no produto.

| id                | modelo               | provedor                                   | motivo                                                              | fonte                               |
| ----------------- | -------------------- | ------------------------------------------ | ------------------------------------------------------------------- | ----------------------------------- |
| `gsi-japan-geoid` | GSI geoid (Japão)    | Geospatial Information Authority of Japan  | conversão e distribuição exigem aprovação sob a 測量法 (Survey Act) | `https://www.gsi.go.jp/ENGLISH/`    |
| `egm2020`         | EGM2020              | NGA (EUA)                                  | sem download público                                                | `https://earth-info.nga.mil/`       |
| `xgm2020`         | XGM2020              | GFZ German Research Centre for Geosciences | coeficientes não distribuídos                                       | `https://www.gfz.de/`               |
| `osgm15-uk`       | OSGM15               | Ordnance Survey (Reino Unido)              | licença restritiva                                                  | `https://www.ordnancesurvey.co.uk/` |
| `trimble-geoid`   | Trimble geoid models | Trimble                                    | EULA por dispositivo                                                | `https://www.trimble.com/`          |
| `leica-geoid`     | Leica geoid models   | Leica Geosystems                           | EULA por dispositivo                                                | `https://leica-geosystems.com/`     |
| `carlson-geoid`   | Carlson geoid models | Carlson Software                           | EULA por dispositivo                                                | `https://www.carlsonsw.com/`        |

## Pendências antes de embarcar

1. **IBGE (ação imediata).** Perguntar ao IBGE se a grade derivada pode ser redistribuída; até a
   resposta, `redistribution` fica `unverified` e o `actionRequired` não sai do código.
2. **NGA (EGM2008/EGM96).** Transcrever o termo de uso e decidir se o texto cobre a reamostragem
   10′ embarcada em `public/geoid/`.
3. **NRCan.** Transcrever a cláusula de permissão (OGL-Canadá) antes de qualquer download no
   build. O NGS já foi lido: `US-GOV-PUBLIC` (`verified`). A LINZ também: `CC-BY-4.0`
   (`verified`, atribuição obrigatória).
4. **Campos `VERIFICAR`.** Resolução, cobertura, formato e data de cada candidato estrangeiro
   precisam ser confirmados na documentação oficial — hoje são hipóteses de trabalho. O GEOID18
   já foi reconfirmado (1′, 2041×4201, CONUS) e o NZGeoid2016 também (1′, 1801×2101, 25°S–60°S,
   160°E–190°E); nenhum dos dois está mais nesta lista.
5. **Oráculos.** Nenhum candidato estrangeiro tem oráculo de paridade definido neste documento.
   O GEOID18 (NGS) e o NZGeoid2016 (LINZ) são `fidelity-only` (G1) porque as APIs/conversores
   oficiais não foram confirmados; sem G2 eles não ganham selo "oficial".

## Verificação automatizada

```bash
node scripts/build-geoid-grid.mjs --build us-geoid18 --write   # candidato + amostra do G1
node scripts/build-geoid-grid.mjs --check-fidelity us-geoid18  # G1 (520 + 20 nós; fonte ou fixture)
npm run test:slice src/lib/__tests__/geoid18Fidelity.test.ts   # G1 (540 amostras + 2.145.121 nós)
node scripts/build-geoid-grid.mjs --build nz-nzgeoid2016 --write
node scripts/build-geoid-grid.mjs --check-fidelity nz-nzgeoid2016  # G1 (600 + 30 nós + antimeridiano)
npm run test:slice src/lib/__tests__/nzgeoid2016Fidelity.test.ts  # G1 portátil (520 + 30 + 20)
npm run check:geoid                                            # tabela status × licença + gate
npm run test:slice src/lib/__tests__/geoidCatalog.test.ts       # invariantes do catálogo
```

O CLI ainda **não** faz parte de `npm run verify`; entra quando S2–S8 estabilizarem o catálogo.
