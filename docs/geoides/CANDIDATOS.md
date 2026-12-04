# Catálogo de geoides candidatos

> Escopo: etapa **S1** do deepwork `geoides-abertos-multimodelo`. Este documento é a ficha de
> due diligence de licença e de produto de cada modelo geoidal avaliado. A fonte executável é
> [`src/lib/geoidCatalog.ts`](../../src/lib/geoidCatalog.ts); divergência entre os dois é bug.
>
> Levantamento em **2026-12-03**. Fatos de licença marcados como verificados foram lidos na fonte
> oficial nesta sessão. Onde não houve leitura, o campo está marcado **VERIFICAR** — nenhum campo
> técnico não reconfirmado deve ser tratado como contrato. As etapas **S7/S8a/S8b** geraram os
> candidatos reais (GEOID18 CONUS, NZGeoid2016 e AUSGeoid2020) em `public/geoid/candidates/`; todos
> ficam fora do precache e nenhum tem download automático. Na UI, **US** (GEOID18) e **NZ**
> (NZGeoid2016) aparecem no grupo **Experimentais**, com o rótulo textual e a atribuição exigida;
> **AU** (AUSGeoid2020) aparece em **Indisponíveis** porque o caminho de download de candidato ainda
> não está implementado na UI — o artefato existe no repositório, mas o app não o oferece. Habilitar
> o AU na UI é follow-up: depende de implementar o download de candidato.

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

| id                  | modelo                | provedor             | grandeza | altura            | resolução nativa → embarcada | status      | licença               | redistribuição |
| ------------------- | --------------------- | -------------------- | -------- | ----------------- | ---------------------------- | ----------- | --------------------- | -------------- |
| `ibge-hgeohnor2025` | hgeoHNOR2025          | IBGE                 | ζ        | normal            | 5′/2′ → 5′/2′ (HG25 v1)      | `shipped`   | `IBGE-PUBLIC-FILES`   | `unverified`   |
| `egm2008`           | EGM2008               | NGA (EUA)            | N        | ortométrica       | 5′ → 10′                     | `shipped`   | `NGA-EGM2008`         | `unverified`   |
| `au-ausgeoid2020`   | AUSGeoid2020          | Geoscience Australia | S        | datum local (AHD) | 1′ → 4′ (candidato)          | `candidate` | `CC-BY-4.0`           | `verified`     |
| `nrcan-cgg2013a`    | CGG2013a              | NRCan                | N        | ortométrica       | 2′ → —                       | `candidate` | `OGL-CANADA`          | `unverified`   |
| `ngs-geoid18`       | GEOID18               | NOAA/NGS             | N        | ortométrica       | 1′ → 2′ (candidato)          | `candidate` | `US-GOV-PUBLIC`       | `verified`     |
| `linz-nzgeoid2016`  | NZGeoid2016           | LINZ                 | ζ        | normal            | 1′ → 2′ (candidato)          | `candidate` | `CC-BY-4.0`           | `verified`     |
| `ngs-napgd2022`     | GEOID2022 (NAPGD2022) | NOAA/NGS             | N        | ortométrica       | 1′ → —                       | `watchlist` | `NGS-NAPGD2022-TERMS` | `unverified`   |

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
| **actionRequired**               | consultar o IBGE sobre licença de redistribuição; consulta preparada em 2026-12-03 em [`CONSULTA-IBGE.md`](CONSULTA-IBGE.md), aguardando resposta      |

**A exceção declarada.** Este é o único caso aceito de `shipped` + `unverified`: a pendência está
nomeada em `actionRequired`. Remover o campo quebra o teste (`shipped-unverified-without-action`) e
o `check:geoid`. Publicidade de arquivo não é licença — a frase do IBGE diz que os arquivos são
acessíveis, não que uma obra derivada (a grade HG25) pode ser redistribuída. A consulta formal está em
[`CONSULTA-IBGE.md`](CONSULTA-IBGE.md), com cinco perguntas objetivas e o plano de ação para cada
resposta.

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

## 3. `au-ausgeoid2020` — AUSGeoid2020

| Campo                            | Valor                                                                                                                                   |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **id**                           | `au-ausgeoid2020`                                                                                                                       |
| **nome**                         | AUSGeoid2020                                                                                                                            |
| **provedor**                     | Geoscience Australia                                                                                                                    |
| **grandeza**                     | **S — separação** entre o elipsoide GDA2020 e o AHD (não é ondulação geoidal / ζ)                                                       |
| **altura resultante**            | altitude no **datum vertical local AHD** (GDA2020) — `heightType: local-datum`                                                          |
| **datum**                        | AHD / GDA2020                                                                                                                           |
| **resolução nativa → embarcada** | 1′ (3180×4860) → **4′** (1215×795, média 4×4) no candidato GEO1                                                                         |
| **cobertura**                    | 93°E–173.983°E, 8°S–60.983°S; **onshore** (2.852.944 nós 1′ válidos; o restante do retângulo é mar marcado com o sentinela `-999`)      |
| **formato**                      | NTv2/GSB oficial (oeste-positivo, unidade `metre`, registro `END`) → GEO1 `int16` cm com máscara onshore/offshore                       |
| **download**                     | `AUSGeoid2020_20180201.gsb` — **247.277.168 B**, sha256 `aa40b895…`                                                                     |
| **artefato**                     | `public/geoid/candidates/au-ausgeoid2020.geo1` — **2.053.413 B** (965.925 nós, 179.586 válidos), sha256 `f7751162…`                     |
| **URL**                          | `https://www.ga.gov.au/scientific-topics/positioning-navigation/geodesy/ahdgm/ausgeoid2020`                                             |
| **data do modelo**               | 2018-02-01 (`CREATED=01022018` no cabeçalho GSB)                                                                                        |
| **licença (id)**                 | `CC-BY-4.0`                                                                                                                             |
| **licença (url)**                | `https://www.ga.gov.au/copyright`                                                                                                       |
| **licença (texto)**              | "All material on this website is licensed under the Creative Commons Attribution 4.0 International Licence"                             |
| **licença (redistribution)**     | `verified`                                                                                                                              |
| **atribuição exigida**           | "© Commonwealth of Australia (Geoscience Australia) 2026"                                                                               |
| **oráculo de paridade (G2)**     | **não há** — o serviço AUSGeoid da GA não foi exercitado; `verification: 'fidelity-only'`, G2 não executado                             |
| **status**                       | `candidate`                                                                                                                             |
| **verificação**                  | `fidelity-only`                                                                                                                         |
| **motivo**                       | modelo australiano com separação para o AHD e licença CC BY 4.0 verificada; candidato fora do precache; UI: Indisponível, sem download. |

**Gate G1 (fidelidade), medido em 2026-12-03.** O `.geo1` foi comparado com a fonte **4′ decimada**
(não com o arquivo 1′ original) em **650 pontos**: 600 pseudoaleatórios (semente `0x415532303230`),
30 nós exatos e 20 nós de costa. A máscara foi conferida nó a nó.

| métrica                    | resultado                                       | teto |
| -------------------------- | ----------------------------------------------- | ---- |
| `max │Δ│` (quantização cm) | **0,477 cm**                                    | 1,5  |
| `P95 │Δ│`                  | **0,386 cm**                                    | 0,8  |
| divergências de máscara    | **0** em 965.925 nós (0 também nos 20 de costa) | 0    |

O erro é só o da quantização `int16` (`round(sep/0,01 m)` → ±0,5 cm). A média 4×4 desloca o valor
para o centro da célula a NE (+1,5′ lat/lon) e suaviza o recorte onshore; o viés frente ao 1′
original é **informativo e está fora do G1**, registrado no manifesto
(`gate.decimationMaxCm` = 34,713 cm, `gate.decimationP95Cm` = 20,824 cm):

| métrica (viés 4×4 vs 1′, informativo) | resultado |
| ------------------------------------- | --------: |
| `max │Δ│`                             |   34,7 cm |
| `P95 │Δ│`                             |   20,8 cm |

**Três correções no adapter NTv2** (detalhadas em [`ADAPTERS.md`](ADAPTERS.md)): o GSB da GA usa a
convenção **oeste-positivo** (`E_LONG=-626340`, `W_LONG=-334800` = 174°E/93°E), grava **metros** no
band 0 (`unit: 'metre'`, sem conversão de segundos de arco) e traz um registro **`END`** de 16 B
após os nós. O parser detecta a convenção pela ordem, desliga a conversão em metros e aceita o
`END` como fecho canônico; o primeiro band é lido cru e `-999` vira nó mascarado, não valor.
Reprodução: `node scripts/build-geoid-grid.mjs --check-fidelity au-ausgeoid2020`.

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
| **motivo**                       | fonte aberta e reconhecida pelo adapter `ngs-bin` desde S6; candidato publicado para o gate G1, fora do precache; UI: Experimental              |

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
entra em `includeAssets`, não é precacheado e a UI o lista como Experimental, sem download automático. Reprodução:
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
| **motivo**                       | modelo oficial neozelandês, licença aberta; candidato fora do precache; na UI é listado como Experimental até o gate de integração                                                                   |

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
   já foi reconfirmado (1′, 2041×4201, CONUS), o NZGeoid2016 também (1′, 1801×2101, 25°S–60°S,
   160°E–190°E) e o AUSGeoid2020 também (1′, 3180×4860, 93°E–173.983°E / 8°S–60.983°S, separação
   para o AHD, 2018-02-01); nenhum dos três está mais nesta lista. Falta o CGG2013a.
5. **Oráculos.** Nenhum candidato estrangeiro tem oráculo de paridade definido neste documento.
   O GEOID18 (NGS), o NZGeoid2016 (LINZ) e o AUSGeoid2020 (GA) são `fidelity-only` (G1) porque as
   APIs/conversores oficiais não foram confirmados; sem G2 eles não ganham selo "oficial".

## Verificação automatizada

```bash
node scripts/build-geoid-grid.mjs --build us-geoid18 --write   # candidato + amostra do G1
node scripts/build-geoid-grid.mjs --check-fidelity us-geoid18  # G1 (520 + 20 nós; fonte ou fixture)
npm run test:slice src/lib/__tests__/geoid18Fidelity.test.ts   # G1 (540 amostras + 2.145.121 nós)
node scripts/build-geoid-grid.mjs --build nz-nzgeoid2016 --write
node scripts/build-geoid-grid.mjs --check-fidelity nz-nzgeoid2016  # G1 (600 + 30 nós + antimeridiano)
npm run test:slice src/lib/__tests__/nzgeoid2016Fidelity.test.ts  # G1 portátil (520 + 30 + 20)
node scripts/build-geoid-grid.mjs --build au-ausgeoid2020 --write
node scripts/build-geoid-grid.mjs --check-fidelity au-ausgeoid2020  # G1 (600 + 30 + 20 de costa; máscara nó a nó)
npm run check:geoid                                            # tabela status × licença + gate
npm run test:slice src/lib/__tests__/geoidCatalog.test.ts       # invariantes do catálogo
```

O CLI ainda **não** faz parte de `npm run verify`; entra quando S2–S8 estabilizarem o catálogo.
