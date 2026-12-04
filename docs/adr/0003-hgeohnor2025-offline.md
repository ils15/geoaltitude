# ADR 0003 — Grade hgeoHNOR2025 offline (HG25)

- **Status:** aceito
- **Data:** 2026-12-03
- **Contexto do plano:** `hgeohnor2025-offline`

## Contexto

A API pública do IBGE é a fonte oficial do hgeoHNOR2025 e continua sendo o caminho padrão. Funcionar sem rede exige embarcar as grades IMBI5/SANT2, mas o ASCII publicado **não traz máscara de cobertura**: é um retângulo denso de 516×492 nós (5′) mais a malha 96×96 de Santana (2′). O `fora_grid` da API só é reproduzível por sondagem: 263.088 nós em 40,6 min, 0 retries e 7/7 asserções. A API é **mais restritiva** que o polígono publicado — 1.838 nós `fora` caem dentro do polígono Santana —, então usar o polígono como cobertura superestimaria o modelo.

## Decisão

**1. Formato HG25.** Um binário little-endian com as duas malhas: ζ em float32 (m), σ em uint8 (cm), bitmap de cobertura LSB-first (bit 1 = nó válido), `GridDesc` de 60 B, linha 0 = sul (coluna 0 = oeste) e polígono Santana embutido. Total de 1.349.568 B — 64% do teto de 2 MiB por arquivo precacheado — e reprodutível byte a byte (sha256 registrado no manifesto e conferido por `--check`).

**2. Interpolação.** Spline cúbica global **not-a-knot**, escolhida empiricamente: Catmull-Rom deu `max 19,26 cm`; uma sonda 1D mostrou resíduo local de 5 mm contra **0,5 mm** do not-a-knot. A máscara decide **apenas cobertura** — nunca suaviza nem inventa ζ. Custo: ~3 MB de coeficientes em memória, parse de 0,7 ms e primeiro `sample` de 19,7 ms.

**3. Fonte.** `auto` (padrão), `api` ou `local`. `auto` consulta a API primeiro e só cai para a grade em falha de transporte/timeout, 429 ou 5xx; 4xx de negócio (400/404) e `fora_grid` nunca acionam fallback. No lote, `auto` cai para a grade local **por bloco** (não por ponto); o resumo final indica os pontos em fallback; `api` nunca faz fallback.

## Paridade medida (gate de publicação)

Amostrados 127/127 (96 com valor, 31 `fora_grid`); `max |Δ| = 0,5 mm`, `P95 = 0,5 mm`, cobertura 100% e σ com pior desvio de 1,7 cm. O gate bloqueante é `max |Δ| ≤ 2 cm` e `P95 ≤ 1 cm`.

## Alternativas descartadas

- **Grade no bundle sem máscara:** inventaria ζ no oceano e em áreas sem cobertura.
- **Polígono como cobertura:** superestima — a API marca 1.838 nós internos como `fora`.
- **Bilinear:** P95 de 4,76 cm, acima do gate.
- **Catmull-Rom:** 2 cm ou mais; 19,26 cm de máximo na amostra.
- **Sondar em runtime:** custo de 40,6 min e dependência de rede no caminho offline.

## Consequências

- Precache cresce **+1,29 MiB** (total ~5,56 MiB); o install passa a trazer a grade e o app abre offline.
- Atualizar o modelo exige nova sondagem da máscara e `--check` verde antes de publicar; o binário não é editável à mão.
- A borda de cobertura pode diferir da API em ~½ célula; o app avisa `fora_grid` em vez de estimar.
- A API segue como fonte oficial e padrão; a grade local é cópia datada, com versão e proveniência no resultado.
- **Atualização S5:** o Brasil passou a ser publicado em `GEO1` (`public/geoid/br-hgeohnor2025-v1.geo1`, 1.349.240 B); o `HG25` (`hgeohnor2025-v1.bin`) continua legível por uma release como ponte e será removido na próxima release.
- **Licença em revisão:** a redistribuição do binário derivado segue `unverified` — consulta formal ao IBGE preparada em 2026-12-03 em [`docs/geoides/CONSULTA-IBGE.md`](../geoides/CONSULTA-IBGE.md), aguardando resposta.
