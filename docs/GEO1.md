# GEO1 — formato binário geoidal multimodelo

> Escopo: etapa **S2** do deepwork `geoides-abertos-multimodelo`, sucessor do formato
> [HG25](../docs/adr/0003-hgeohnor2025-offline.md). Este documento é o contrato de bytes do
> arquivo e da API de leitura em [`src/lib/geo1Grid.ts`](../src/lib/geo1Grid.ts). Para o catálogo
> de modelos e licenças, ver [`geoides/CANDIDATOS.md`](geoides/CANDIDATOS.md).
>
> **Todos os inteiros e floats são little-endian.** O `sha256` do arquivo **não** fica no
> cabeçalho: vai no manifesto JSON ao lado do `.bin`, como já acontece no HG25.

## 1. Por que existe

O HG25 resolve o Brasil com um layout fixo: cabeçalho de 32 B, `GridDesc` de 60 B, ζ `float32`,
σ `uint8` e máscara. Ele não tem metadados de modelo (provedor, licença, versão, datum) e não
acomoda mais de um modelo/país. O GEO1 generaliza o mesmo payload para **vários modelos no mesmo
arquivo**, sem quebrar o HG25:

- um cabeçalho de 48 B com contagens e offsets de tabelas;
- uma tabela de **modelos** (128 B cada) com atribuição e licença;
- uma tabela de **grades** (96 B cada) com geometria e kernel;
- uma **string table** UTF-8 com os textos de atribuição;
- um **payload** com valores (`float32` ou `int16` cm), máscara opcional e σ opcional.

O leitor também aceita um arquivo **HG25** (magic `HG25`) e devolve o modelo convertido
`ibge-hgeohnor2025`. Essa é a rede de segurança da migração BR → GEO1.

## 2. Cabeçalho (48 B)

| Offset | Bytes | Campo           | Tipo    | Regra                                                                            |
| -----: | ----: | --------------- | ------- | -------------------------------------------------------------------------------- |
|    `0` |     4 | `magic`         | char[4] | `GEO1` ou `HG25` (compatibilidade)                                               |
|    `4` |     2 | `formatVersion` | `u16`   | `1`                                                                              |
|    `6` |     2 | `headerBytes`   | `u16`   | `48`                                                                             |
|    `8` |     2 | `modelCount`    | `u16`   | `> 0`                                                                            |
|   `10` |     2 | `gridCount`     | `u16`   | `> 0`                                                                            |
|   `12` |     2 | `flags`         | `u16`   | bit 0 = máscara global opcional; bit 1 = σ presente                              |
|   `14` |     2 | `reserved`      | `u16`   | `0`                                                                              |
|   `16` |     4 | `stringsOffset` | `u32`   | offset absoluto da string table                                                  |
|   `20` |     4 | `stringsBytes`  | `u32`   | tamanho total da string table                                                    |
|   `24` |     4 | `modelsOffset`  | `u32`   | offset absoluto da tabela de modelos                                             |
|   `28` |     4 | `modelsBytes`   | `u32`   | deve ser `modelCount × 128`                                                      |
|   `32` |     4 | `gridsOffset`   | `u32`   | offset absoluto da tabela de grades                                              |
|   `36` |     4 | `gridsBytes`    | `u32`   | deve ser `gridCount × 96`                                                        |
|   `40` |     4 | `payloadOffset` | `u32`   | offset absoluto onde o payload começa (informativo; os dados têm offset próprio) |
|   `44` |     4 | `reserved2`     | `u32`   | `0`                                                                              |

`flags` bit 1 é **contrato**: ligado se e somente se ao menos uma grade tem `sigmaOffset ≠ 0`.
Bit 0 é informativo nesta versão.

## 3. Tabela de modelos (descritor de 128 B)

| Offset | Bytes | Campo            | Tipo     | Regra                                                 |
| -----: | ----: | ---------------- | -------- | ----------------------------------------------------- |
|    `0` |    16 | `id`             | char[16] | ASCII imprimível, ≤15 bytes + NUL, único              |
|   `16` |     2 | `titleIdx`       | `u16`    | índice na string table                                |
|   `18` |     2 | `providerIdx`    | `u16`    | índice na string table                                |
|   `20` |     2 | `licenseTextIdx` | `u16`    | índice na string table, ou `0xFFFF` (ausente)         |
|   `22` |     2 | `licenseUrlIdx`  | `u16`    | índice na string table, ou `0xFFFF` (ausente)         |
|   `24` |     2 | `versionIdx`     | `u16`    | índice na string table, ou `0xFFFF` (ausente)         |
|   `26` |     2 | `datumIdx`       | `u16`    | índice na string table, ou `0xFFFF` (ausente)         |
|   `28` |     2 | `regionIdx`      | `u16`    | índice na string table, ou `0xFFFF` (ausente)         |
|   `30` |     1 | `licenseId`      | `u8`     | ver tabela de licenças                                |
|   `31` |     1 | `heightType`     | `u8`     | ver tabela de altura                                  |
|   `32` |     1 | `quantity`       | `u8`     | ver tabela de grandeza                                |
|   `33` |     1 | `kernel`         | `u8`     | ver tabela de kernels                                 |
|   `34` |     2 | `gridFirst`      | `u16`    | primeira grade do modelo (índice na tabela de grades) |
|   `36` |     2 | `gridCount`      | `u16`    | número de grades do modelo (`> 0`)                    |
|   `38` |     4 | `modelDate`      | `u32`    | `YYYYMMDD`                                            |
|   `42` |     4 | `retrievedAt`    | `u32`    | `YYYYMMDD` da obtenção                                |
|   `46` |     4 | `bytes`          | `u32`    | tamanho do arquivo/modelo (informativo)               |
|   `50` |     4 | `reserved`       | `u32`    | `0`                                                   |
|   `54` |    74 | —                | —        | padding zero até 128 B                                |

As faixas `gridFirst..gridFirst+gridCount` de todos os modelos devem ser disjuntas e cobrir todas
as grades; uma grade órfã ou compartilhada é erro de contrato.

### Identificadores curtos

`id` é `char[16]`: **no máximo 15 bytes ASCII imprimíveis (0x20–0x7E) mais o NUL**. O writer
rejeita com mensagem explícita qualquer id vazio, não ASCII ou com 16 bytes ou mais — não há
truncamento silencioso. O mesmo vale para `gridId`, que é `char[8]` (≤ 7 bytes + NUL).

O id é a chave estável do arquivo, não o nome de exibição. Nomes oficiais mais longos ficam no
`title`, na string table (por exemplo `modelo-id=ibge-hgeohnor2025`) e no manifesto. Convenção
adotada:

| Modelo oficial      | `id` (≤ 15 ASCII) |
| ------------------- | ----------------- |
| hgeoHNOR2025 (IBGE) | `hgeohnor2025`    |
| GEOID18 (NGS)       | `geoid18`         |
| AUSGeoid2020 (GA)   | `ausgeoid2020`    |
| CGG2013a (NRCan)    | `cgg2013a`        |
| NZGeoid2016 (LINZ)  | `nzgeoid2016`     |

`ibge-hgeohnor2025` tem 17 bytes e **não** cabe no descritor; por isso o binário GEO1 do Brasil usa
`hgeohnor2025` e preserva o nome completo na string table. O catálogo
([`src/lib/geoidCatalog.ts`](../src/lib/geoidCatalog.ts)) mantém o mapeamento `id` → `binaryId` e o
teste garante que todo `binaryId` é único e cabe na regra.

## 4. Tabela de grades (descritor de 96 B)

| Offset | Bytes | Campo         | Tipo    | Regra                                                     |
| -----: | ----: | ------------- | ------- | --------------------------------------------------------- |
|    `0` |     8 | `gridId`      | char[8] | ASCII imprimível, ≤7 bytes + NUL, único                   |
|    `8` |     2 | `modelIndex`  | `u16`   | índice na tabela de modelos                               |
|   `10` |     1 | `quantity`    | `u8`    | ver tabela de grandeza                                    |
|   `11` |     1 | `dtype`       | `u8`    | `0` = `float32`; `1` = `int16` (cm)                       |
|   `12` |     1 | `orientation` | `u8`    | `0` = row0 sul/lon −180..180; `1` = row0 norte/lon 0..360 |
|   `13` |     1 | `maskKind`    | `u8`    | `0` = nenhuma; `1` = bitmap                               |
|   `14` |     4 | `width`       | `u32`   | `> 0`                                                     |
|   `18` |     4 | `height`      | `u32`   | `> 0`                                                     |
|   `22` |     8 | `lat0`        | `f64`   | latitude do nó (0,0) **no sistema do arquivo**            |
|   `30` |     8 | `lon0`        | `f64`   | longitude do nó (0,0) **no sistema do arquivo**           |
|   `38` |     8 | `latStep`     | `f64`   | passo de latitude, `> 0`                                  |
|   `46` |     8 | `lonStep`     | `f64`   | passo de longitude, `> 0`                                 |
|   `54` |     4 | `dataOffset`  | `u32`   | offset absoluto dos valores                               |
|   `58` |     4 | `dataBytes`   | `u32`   | exatamente `w·h·4` (`float32`) ou `w·h·2` (`int16`)       |
|   `62` |     4 | `maskOffset`  | `u32`   | offset absoluto da máscara (`0` quando `maskKind = 0`)    |
|   `66` |     4 | `sigmaOffset` | `u32`   | offset absoluto de σ (`0` = ausente)                      |
|   `70` |     4 | `scale`       | `f32`   | multiplicador do valor bruto                              |
|   `74` |     4 | `offset`      | `f32`   | soma aplicada depois do multiplicador                     |
|   `78` |    18 | —             | —       | padding zero até 96 B                                     |

`orientation 1` cobre o `GE1A` do EGM2008 (linha 0 ao norte, longitude 0..360). O leitor normaliza
tudo para o referencial canônico do HG25: **row 0 = sul**, longitude em `[−180, 180)`.

Uma grade `orientation 0` cuja borda leste passa de 180° (caso do `NZGeoid2016`, 160°E–190°E,
`lon0 = 160`) é armazenada com a longitude **leste contínua** e o leitor enrola a consulta para
`[lon0, lon0+360)` antes de calcular a coluna — o mesmo tratamento da `orientation 1`. Sem isso,
179,9°W cairia fora do retângulo. Para grades que não cruzam o antimeridiano (Brasil), o caminho
continua idêntico e preserva o último bit da spline.

## 5. Enumerações

| Campo        | Código | Nome              | Significado                                     |
| ------------ | -----: | ----------------- | ----------------------------------------------- |
| `licenseId`  |    `0` | `PUBLIC_DOMAIN`   | domínio público                                 |
|              |    `1` | `CC0`             | Creative Commons Zero                           |
|              |    `2` | `CC_BY_4_0`       | Creative Commons Attribution 4.0                |
|              |    `3` | `OGL_CANADA`      | Open Government Licence – Canada                |
|              |    `4` | `LICENCE_OUVERTE` | Licence Ouverte (Etalab)                        |
|              |    `5` | `CUSTOM`          | termo próprio, transcrito em `licenseTextIdx`   |
| `heightType` |    `0` | `NORMAL`          | `H = h − ζ` (altitude normal; REALT-2018)       |
|              |    `1` | `ORTHO`           | `H = h − N` (altitude ortométrica)              |
|              |    `2` | `LOCAL_DATUM`     | datum vertical local                            |
| `quantity`   |    `0` | `ZETA`            | anomalia de altura do quase-geoide (ζ)          |
|              |    `1` | `N`               | ondulação geoidal (N)                           |
|              |    `2` | `SEP`             | separação (S)                                   |
| `kernel`     |    `0` | `SPLINE_GLOBAL`   | spline cúbica global not-a-knot (mesma do HG25) |
|              |    `1` | `BICUBIC_LOCAL`   | Catmull-Rom 4×4 com índices clampados           |
|              |    `2` | `BILINEAR`        | interpolação bilinear                           |

## 6. String table

Em `stringsOffset`:

| Offset (relativo a `stringsOffset`) | Bytes | Campo           |
| ----------------------------------: | ----: | --------------- |
|                                 `0` |     4 | `count` (`u32`) |
|                                `+4` |   `8` | entrada 0       |
|                                `+4` |   `8` | entrada 1 (…)   |
|              `4 + 8·count + cursor` |     ≤ | dados UTF-8     |

Cada entrada tem `offset u32` e `length u32`, **relativos a `stringsOffset`**. O primeiro byte de
dados começa em `4 + 8·count`; portanto `offset ≥ 4 + 8·count` e `offset + length ≤ stringsBytes`.
O índice usado nos descritores é a posição da entrada (0-based). `0xFFFF` marca campo opcional
ausente. A decodificação é UTF-8 estrita.

## 7. Payload

Os valores são **row-major** no sistema de índices declarado pela grade:

- `orientation 0`: índice `row · width + col`, `row 0` = latitude mínima (sul), `col 0` = longitude
  mínima (oeste), crescendo para o leste; longitude negativa a oeste.
- `orientation 1`: `row 0` = latitude máxima (norte), `row` cresce para o sul; `col 0` = `lon0`
  (0..360), crescendo para o leste.

O valor físico é sempre `raw · scale + offset`, com `raw` `float32` (`dtype 0`) ou `int16` em
centímetros (`dtype 1`). Exemplo: `raw = 1234`, `scale = 0,01`, `offset = 0` → `12,34 m`
(o `scale` é `float32`, então o resultado carrega o ruído de representação de ~3 × 10⁻⁷ m).

A máscara, quando existe, tem `ceil(width · height / 8)` bytes, **LSB-first**, na mesma ordem de
linhas do payload: bit 1 = nó válido. `coverage()` e `sample()` consideram o nó válido mais próximo;
a máscara decide **cobertura**, nunca interpolação. σ, quando presente, é `uint8` em centímetros,
também na ordem do payload; a amostra devolve o máximo dos quatro cantos válidos da célula
(conservador, como no HG25).

## 8. API de leitura

[`src/lib/geo1Grid.ts`](../src/lib/geo1Grid.ts) exporta:

- `parseGeo1Grid(buffer: ArrayBuffer): Geo1GridModel` — valida e devolve o modelo. Magic `HG25` é
  convertido para `ibge-hgeohnor2025` (amostragem delegada ao leitor HG25, igualdade bit a bit).
- `model.models` / `model.grids` — descritores imutáveis e já validados.
- `model.strings` — string table UTF-8 na ordem do arquivo.
- `model.polygons` / `model.polygon(modelId)` — polígonos `poligono-<nome>=lon,lat;…` e o primeiro
  associado ao modelo. Cada `Geo1GridDescriptor.polygon` recebe o polígono cujo nome tem o `id` da
  grade como prefixo (`SANT` → `poligono-santana`).
- `model.sample(modelId, lat, lon): Geo1Sample | null` — `value`, `sigma?`, `quantity`,
  `heightType`, `modelId`, `gridId`, `modelo`. `null` significa **fora de cobertura**.
- `model.coverage(modelId, lat, lon): boolean` — `true` se `sample` devolveria valor.
- `model.attribution(modelId): Geo1Attribution | null` — provedor, licença, texto/URL, versão e
  `modelDate`.

Para modelos com mais de uma grade, a amostragem usa a **primeira grade, na ordem do arquivo**,
cujo retângulo contém o ponto, cujo polígono (quando declarado) contém o ponto e cujo nó mais
próximo é válido. O polígono decide **cobertura**, nunca interpolação. Modelos sem polígono seguem
pelo retângulo + máscara. O writer deve ordenar as grades da realização mais específica para a mais
ampla.

O kernel é escolhido por modelo (`model.kernel`). `SPLINE_GLOBAL` reutiliza o núcleo extraído do
HG25 em [`geoidSpline.ts`](../src/lib/geoidSpline.ts) — a mesma aritmética, sem duplicação.

### Normalização de orientação

`orientation 1` tem as linhas invertidas no acesso (linha canônica `r` lê a linha de arquivo
`height − 1 − r`) e `lon0` normalizada para `[−180, 180)`. A consulta é enrolada para
`[lon0, lon0 + 360)`. `orientation 0` não enrola: uma longitude fora do retângulo devolve `null`.

### Compatibilidade HG25

Um buffer cujo primeiro campo é `HG25` é lido por `parseHgeohnorGrid` e exposto como modelo GEO1
`ibge-hgeohnor2025` (`heightType = NORMAL`, `quantity = ZETA`, `kernel = SPLINE_GLOBAL`). O teste
de compatibilidade exige igualdade bit a bit em 20 pontos (nós e interpolação) e o mesmo campo
`modelo` (`hgeoHNOR2025_IMBITUBA` / `hgeoHNOR2025_SANTANA`).

### Adapter BR (`scripts/build-geoid-grid.mjs --build br`)

O primeiro artefato GEO1 real é gerado a partir do HG25 publicado
(`public/geoid/hgeohnor2025-v1.bin`). Sem `--write` o build fica **em memória**; com
`--write` ele publica `public/geoid/br-hgeohnor2025-v1.geo1`, o manifesto
`public/geoid/br-hgeohnor2025-v1.json` e regenera `src/lib/hgeohnor2025GridInfo.ts`.
Ele usa `id = hgeohnor2025` (o nome oficial
`ibge-hgeohnor2025` não cabe em `char[16]`; fica em `modelo-id=…` na string table), `quantity = ZETA`,
`heightType = NORMAL`, `kernel = SPLINE_GLOBAL`, `orientation = 0`, `float32` + σ `uint8` + máscara,
e a ordem de grades **SANT, IMBI** (realização específica primeiro). O polígono Santana é preservado
em `poligono-santana=…` na string table e **é usado** por `targetFor` antes de aceitar a grade SANT.
Sem ele a cobertura se alargaria para o halo do retângulo (bug A1: 833 de 627.264 pontos devolviam ζ
de SANT onde o HG25 devolve `null`). O gate raster de
[`geo1CoverageParity.test.ts`](../src/lib/__tests__/geo1CoverageParity.test.ts) varre a área em passo
de 0,01° e exige **0 divergências** de cobertura entre GEO1 e HG25.

`--check-equivalence br` compara o HG25 de origem com o GEO1 gerado: os 263.088 nós (ζ `Object.is`,
σ e máscara byte a byte), os metadados do modelo/grade e os 127 fixtures de paridade via `sample()`
(incluindo os 31 `fora_grid` → `null`). Ele falha com exit 1 se qualquer contador for diferente de
zero.

## 9. Erros de contrato

`Geo1Error` carrega `reason` distinto por validação. O parser nunca "conserta" um binário:

| `reason`      | Quando dispara                                                           |
| ------------- | ------------------------------------------------------------------------ |
| `truncated`   | buffer menor que 4 B (magic) ou menor que 48 B com magic `GEO1`          |
| `magic`       | magic diferente de `GEO1`/`HG25`                                         |
| `version`     | `formatVersion ≠ 1`                                                      |
| `header`      | `headerBytes ≠ 48`, contagens zero ou acima do limite                    |
| `offset`      | tabela/faixa fora do buffer ou começando dentro do cabeçalho             |
| `descriptor`  | `modelsBytes`/`gridsBytes` inconsistentes com as contagens               |
| `string`      | string table ilegível, UTF-8 inválido ou índice fora da tabela           |
| `model`       | `id` duplicado, enum de modelo inválido ou faixa de grades inconsistente |
| `grid`        | `id` duplicado, dimensão inválida ou `modelIndex` órfão                  |
| `quantity`    | código de grandeza desconhecido                                          |
| `dtype`       | código de `dtype` desconhecido                                           |
| `orientation` | código de orientação desconhecido                                        |
| `mask`        | máscara fora do buffer ou com tamanho inválido                           |
| `sigma`       | σ fora do buffer ou incoerente com `flags` bit 1                         |
| `payload`     | `dataBytes` incompatível com `w × h × tamanho do dtype`                  |

## 10. Manifesto

O `sha256` do binário fica no manifesto JSON ao lado do arquivo — mesma convenção do HG25. O
manifesto publicado pelo adapter BR (`br-hgeohnor2025-v1.json`) traz `format`/`formatVersion`,
`arquivo`, `bytes`, `sha256`, `binaryId`, `modelo` (id completo, provedor, licença, datum, tipo de
altura, datas), `dims` (modelos, grades e nós), `datas` e `fontes` (origem HG25 com bytes/sha256).
O manifesto é a fonte de integridade; o cabeçalho GEO1 não guarda hash.

## 11. Adapters de fonte (S6)

O contrato único que transforma ASCII do IBGE, binário NGS, NTv2/GSB, BYN, GTX e ISG em grades
prontas para este writer — com `detect`, erro tipado e canários de layout — está em
[`geoides/ADAPTERS.md`](geoides/ADAPTERS.md).
