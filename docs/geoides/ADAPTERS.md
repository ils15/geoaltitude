# Adapters de fonte — contrato e canários (S6)

> Fatia **S6** do deepwork `geoides-abertos-multimodelo`. Nenhum modelo novo é embarcado aqui:
> os adapters apenas transformam arquivos heterogêneos no mesmo contrato que o writer GEO1
> consome. O contrato de bytes do destino está em [`docs/GEO1.md`](../GEO1.md).

## 1. Contrato

Cada `scripts/geoid/adapters/<nome>.mjs` exporta `default` (e `adapter`) com:

```js
{
  id: 'ibge-asc' | 'ngs-bin' | 'ntv2' | 'byn' | 'gtx' | 'isg-asc',
  detect(buffer | path): boolean,
  parse({ buffer, path, meta }): {
    models: [{ id, title, provider, licenseId, … }],
    grids: [{
      gridId, quantity, dtype, orientation, width, height,
      lat0, lon0, latStep, lonStep, values: Float32Array,
      mask?: Uint8Array | null, sigma?: Uint8Array | null,
    }],
  },
  assertions: [{ label, lat, lon, expected, tol, quantity }],
}
```

Regras:

- **Sem dependência nova.** Só `node:fs` e o runtime do Node.
- **Erro tipado.** `GeoidAdapterError` carrega `reason` estável: `signature`, `truncated`,
  `layout`, `unsupported` ou `io`. Testes comparam `reason`, não a mensagem.
- **Nunca corrigir o arquivo.** Se o layout não casar (CRLF ausente, contagem divergente, passo
  irregular, `IKIND` desconhecido), o parser falha. Não há truncamento silencioso nem
  preenchimento de lacunas.
- **Grades normalizadas.** Toda saída usa `ROW0_SOUTH`, longitude em `[-180, 180)` e
  `dtype: 'FLOAT32'`, igual ao referencial canônico do leitor GEO1.
- **σ em centímetros.** Quando presente, `sigma` é `Uint8Array` em cm (contrato GEO1). As
  assertions com `quantity: 'SIGMA'` são avaliadas em metros.
- **Sem build embarcado.** `parse` só valida e reordena; quem grava `.geo1` é o writer existente.

## 2. Formatos e fontes consultadas

| Adapter    | Layout                                                                                         | Fonte documentada                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `ibge-asc` | registro fixo de 36 B (34 chars + CRLF), lon 0..360, lat decrescente, 3 colunas, sem cabeçalho | `scripts/build-hgeohnor2025-grid.mjs --inspect`; ASCII oficiais IMBI5/SANT2                |
| `ngs-bin`  | 44 B: `SLAT,SLON,DLAT,DLON` f64 + `NROWS,NCOLS,IKIND` i32, little-endian; payload f32          | formato NGS/NOAA (GEOID18) e leitor binário do PROJ                                        |
| `ntv2`     | 11 registros de 16 B por cabeçalho; subgrades com 11 registros; valores em segundos de arco    | GDAL `frmts/raw/ntv2dataset.cpp` (3.13); especificação NTv2; dump real do AUSGeoid2020     |
| `byn`      | texto `nrows ncols` + nós `lat lon valor`; binário NRCan de 80 B + inteiros                    | exportação ASCII do GPS-H; NRCan “BYN Grid Format Description” 2023; GDAL `byndataset.cpp` |
| `gtx`      | 40 B big-endian: 4 f64 + 2 i32; payload f32 big-endian, linha 0 = sul                          | GDAL `gtxdataset.cpp`; NOAA VDatum “GTX format”                                            |
| `isg-asc`  | cabeçalho `lat0 lon0 dlat dlon nrows ncols` + `lat lon valor`                                  | contrato compacto da fatia; formato ISG oficial v1.0/v2.0 documentado e fora do escopo     |

Observações que evitam interpretação silenciosa:

- **GTX não é “inteiro × 1e6”**: o cabeçalho real é `4 × f64 + 2 × i32` big-endian. O comentário
  do driver GDAL é a fonte primária; o adapter rejeita a variante antiga com payload `f64`.
- **NTv2 não é “valores em metros”**: quando `GS_TYPE = SECONDS`, o primeiro band é deslocamento
  em segundos de arco. O default (`meta.ntv2.unit = 'arcsecond'`, alias legado `'arcsec'`) converte
  por `30,87 m/″`; modelos verticais que gravam metros no band (ex.: AUSGeoid2020) pedem
  `meta.ntv2.unit = 'metre'` e a conversão é desligada.
- **NTv2 tem duas convenções de longitude**: o padrão grava `E_LONG > W_LONG` (leste positivo). A
  Geoscience Australia grava o AUSGeoid2020 em **oeste positivo**: `E_LONG=-626340` e
  `W_LONG=-334800` são 174°E e 93°E, então o limite leste é numericamente **menor**. O parser
  detecta a convenção pela ordem (`E > W` → leste positivo; `W > E` → oeste positivo, negado para
  voltar a leste positivo), normaliza para `[-180, 180)` e rejeita `E = W` como `layout` em vez de
  adivinhar. O AUSGeoid2020 ainda traz um registro `END` de 16 B após os nós; ele é aceito como
  fecho canônico do GSB, e qualquer outro excedente continua rejeitado.
- **BYN oficial é binário**, não texto. O adapter aceita as duas variantes; o fixture desta fatia
  é texto para manter o layout auditável. O modo texto em linhas (`lat lon v1 … vn`) exige
  `meta.lonStep`, porque o cabeçalho de texto não carrega o passo.
- **ISG oficial** usa `begin_of_head`/`end_of_head` e dados só com valores; o adapter desta fatia
  implementa a variante compacta `lat lon valor` exigida pelo deepwork e rejeita o `.isg` oficial
  como `unsupported` em vez de interpretá-lo errado.

## 3. Fixtures e canários

Fixtures em [`scripts/geoid/__fixtures__/`](../../scripts/geoid/__fixtures__/), gerados por
[`generate.mjs`](../../scripts/geoid/__fixtures__/generate.mjs) de forma determinística:

| Arquivo                 | Grade | Canário principal                                             |
| ----------------------- | ----- | ------------------------------------------------------------- |
| `ibge-sp-tiny.txt` (+σ) | 4×4   | SP `−23.541667/−46.625` → ζ `−3.069`, σ `0.064`; Noronha fora |
| `ibge-macapa-tiny.txt`  | 3×3   | Macapá nó SANT2 `0.041667/−51.041667` → ζ `−22.963`           |
| `ngs-tiny.bin`          | 4×3   | nós SW/NE e fora da grade                                     |
| `ntv2-tiny.gsb`         | 3×3   | 1″ → 30,87 m; 9″ → 277,83 m; σ do erro                        |
| `ntv2-west-tiny.gsb`    | 3×3   | mesma grade com `E_LONG=-7200` (oeste positivo) → idêntica    |
| `ntv2-metre-tiny.gsb`   | 3×3   | `unit: 'metre'` → 1 m/9 m sem conversão de segundos           |
| `byn-tiny.byn` / `.bin` | 3×3   | texto: NW/central/SE; binário: SW/NE e fora                   |
| `gtx-tiny.gtx`          | 3×3   | 1..9 m big-endian e fora                                      |
| `isg-tiny.txt`          | 3×3   | 1..9 m e fora                                                 |

O canário falha se o layout mudar: uma troca de coluna no ASCII do IBGE desloca a amostragem; um
`IKIND` diferente, um CRLF ausente, um passo irregular ou uma contagem divergente viram erro de
`layout`/`unsupported`, nunca um valor plausível por acidente.

## 4. CLI

```bash
node scripts/build-geoid-grid.mjs --detect scripts/geoid/__fixtures__/gtx-tiny.gtx
node scripts/build-geoid-grid.mjs --self-test
node scripts/build-geoid-grid.mjs --self-test ntv2
```

`--detect` roda todos os `sniff` e imprime `RECONHECE`/`não` com evidência (tamanho, magic,
geometria). `--self-test` parseia cada fixture, avalia os canários e imprime a tabela
adapter × canário × esperado × obtido × OK; qualquer falha força exit 1. Os comandos existentes
(`--list`, `--roundtrip`, `--check`, `--build br`, `--check-equivalence br`) não mudam.
