# Consulta ao IBGE — redistribuição de obra derivada do hgeoHNOR2025

- **De:** projeto OpenGeoaltitude — [github.com/ils15/geoaltitude](https://github.com/ils15/geoaltitude) (código aberto)
- **Para:** IBGE — Instituto Brasileiro de Geografia e Estatística (Coordenação de Geodésia)
- **Data:** 2026-12-03
- **Assunto:** autorização para redistribuir obra derivada das grades `hgeoHNOR2025` (IMBI5 5′ e SANT2 2′) em formato binário próprio

## Objeto da consulta

Solicitamos manifestação do IBGE sobre a licença aplicável aos arquivos do `hgeoHNOR2025` e sobre a
permissão de redistribuir uma **obra derivada** dessas grades em aplicativo web de **código aberto e
gratuito**.

## Contexto factual

1. **Origem.** As grades foram obtidas em
   `https://geoftp.ibge.gov.br/modelos_digitais_de_superficie/modelo_de_ondulacao_geoidal/hgeoHNOR2025/grades_hgeoHNOR2025/`,
   cujo FTP declara "Todos os arquivos aqui disponíveis são públicos".
2. **Derivação.** O ASCII oficial (IMBI5 5′ e SANT2 2′) foi convertido para um formato binário próprio
   (`GEO1`), **sem decimação** — nenhum nó foi descartado ou reamostrado.
3. **Máscara de cobertura.** Acrescentamos ao binário uma máscara de cobertura obtida por sondagem da
   API oficial (263.088 nós), para que o app reproduza `fora_grid` sem inventar valores.
4. **Distribuição.** O binário derivado é publicado em
   `https://ils15.github.io/geoaltitude/geoid/br-hgeohnor2025-v1.geo1` (1.349.240 B) e no zip de
   release do projeto.
5. **Limites.** O app não vende, não cobra e **não redistribui os ZIPs originais** do IBGE; distribui
   apenas a conversão binária derivada.
6. **Atribuição.** O IBGE é citado no README, na interface do app e no laudo gerado.

## Perguntas objetivas

1. A licença dos arquivos do FTP permite redistribuição de obra derivada? Qual o instrumento aplicável
   (Lei 12.527/2011, Decreto 8.777/2016, licença específica)?
2. É exigida atribuição em formato específico (texto/citação)? Qual?
3. Há restrição à conversão de formato (ASCII → binário) e à inclusão de máscara de cobertura derivada
   da API?
4. A redistribuição em PWA offline (cache local no navegador) é permitida?
5. Qual o contato/canal oficial para formalizar (e-mail/SEI) e há necessidade de registro?

## O que já fazemos

- Atribuímos o IBGE como fonte oficial no README, na UI e no laudo.
- Não vendemos, não cobramos e não redistribuímos os ZIPs originais.
- Mantemos a API oficial como fonte padrão; a grade local é cópia datada e identificada.
- Declaramos no catálogo (`redistribution: 'unverified'`) que a licença de redistribuição **não** está
  verificada enquanto esta consulta não for respondida.

## O que faremos conforme a resposta

- **Autorizado com atribuição:** mantemos a distribuição e ajustamos o texto de atribuição ao formato
  exigido.
- **Autorizado com condições:** cumprimos as condições e registramos a resposta em `docs/adr/`.
- **Não autorizado:** removemos o binário publicado e o download passa a ser feito pelo usuário
  diretamente do FTP do IBGE, sob demanda.

## Formalização

- **Canal pretendido:** e-mail institucional de geodésia ou SEI, conforme orientação na resposta à
  pergunta 5.
- **Responsável:** `[nome e e-mail do responsável pelo projeto]`

---

Agradecemos a atenção e permanecemos à disposição para esclarecimentos técnicos sobre a derivação.
