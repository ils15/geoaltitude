# Dependências

Política de versões, restrições que não são óbvias pelo `package.json` e como auditar. O objetivo não é listar pacotes, mas registrar **por que** cada exceção existe.

## 1. Runtime e desenvolvimento

- **Runtime** (`dependencies`): React 19, Leaflet e plugins, Recharts, PapaParse, SheetJS, jsPDF, shpjs, `egm96-universal`, `motion`, ícones e utilitários de classe. Tudo é empacotado no bundle do navegador; não há servidor Node em produção.
- **Desenvolvimento** (`devDependencies`): Vite 8, Vitest 5, `@vitejs/plugin-react` 6, Playwright, ESLint 10, Prettier, TypeScript 5.9, Tailwind 4 e o plugin PWA.

O `engines.node` é `>= 22.12.0` porque Vite 8 e Vitest 5 exigem essa faixa; o CI usa Node 22. Rodar com Node mais antigo deve falhar cedo, não gerar comportamento estranho.

### 1.1 Por que cada dependência de runtime está aqui

| Dependência                                      | Papel no produto                                         |
| ------------------------------------------------ | -------------------------------------------------------- |
| `react`, `react-dom`                             | UI declarativa e estado de tela                          |
| `leaflet` + `react-leaflet`                      | Mapa interativo e camadas                                |
| `leaflet.markercluster`, `react-leaflet-cluster` | Agrupamento de pontos no mapa                            |
| `leaflet-draw`, `react-leaflet-draw`             | Desenho e medições geodésicas no mapa                    |
| `recharts`                                       | Perfil altimétrico e gráfico de discrepância             |
| `papaparse`                                      | Leitura de CSV                                           |
| `xlsx`                                           | Leitura de planilha (tarball do CDN, ver 3.1)            |
| `shpjs`                                          | Shapefile com reprojeção pelo `.prj`                     |
| `jspdf`                                          | Relatório técnico em PDF, gerado programaticamente       |
| `egm96-universal`                                | Grade global EGM96 avaliada no navegador (lazy, ver 3.2) |
| `motion`                                         | Transições de interface                                  |
| `lucide-react`                                   | Ícones                                                   |
| `react-hot-toast`                                | Avisos não bloqueantes                                   |
| `clsx`, `tailwind-merge`                         | Composição de classes sem conflito                       |
| `@tailwindcss/vite`                              | Integração do Tailwind ao build                          |

### 1.2 Ferramentas de desenvolvimento

| Dependência                                       | Papel                                             |
| ------------------------------------------------- | ------------------------------------------------- |
| `vite`, `@vitejs/plugin-react`                    | Build e dev server                                |
| `vitest`, `jsdom`                                 | Testes unitários e ambiente DOM quando necessário |
| `@playwright/test`                                | E2E no Chromium                                   |
| `typescript`, `typescript-eslint`                 | Tipos e lint tipo-checado                         |
| `eslint`, `eslint-config-prettier`, `react-hooks` | Lint e regras de hooks                            |
| `prettier`                                        | Formatação                                        |
| `vite-plugin-pwa`, `workbox-*` (transitivo)       | Service worker e manifest                         |
| `tailwindcss`                                     | Motor de CSS                                      |
| `@types/*`                                        | Tipos de bibliotecas sem TypeScript próprio       |

## 2. Política de versão

| Forma                    | Onde                     | Por quê                                                    |
| ------------------------ | ------------------------ | ---------------------------------------------------------- |
| `^` (minor + patch)      | maioria das dependências | Recebe correções e recursos compatíveis via Dependabot     |
| `~` (patch)              | `typescript`             | Menor superfície de quebra em compiler/type-check          |
| URL fixa (tarball)       | `xlsx`                   | Não vem do registry npm; versão é o próprio caminho do CDN |
| Sem faixa, via `engines` | Node                     | Garante a base mínima de Vite 8/Vitest 5                   |

O lockfile (`package-lock.json`) é a fonte efetiva; `npm ci` instala exatamente o que está nele. Dependabot roda semanalmente em grupos (dev e prod, minor/patch) e abre majors isolados para revisão individual.

## 3. Restrições não óbvias

### 3.1 `xlsx` via tarball do CDN da SheetJS

`xlsx` está em `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, não no registry npm. Consequências:

- **Sem provenance npm** e sem o fluxo normal de assinatura/integridade do registry; a confiança é no domínio da SheetJS e no lockfile.
- **Cadência manual**: não há `npm outdated` confiável para esse pacote; atualizar exige trocar a URL e revisar o changelog da SheetJS.
- **Dependabot ignora `xlsx`** de propósito (`.github/dependabot.yml`), porque não resolve versão de uma URL de tarball.

O pacote é carregado por `import()` dinâmico e fica fora do precache do PWA (ver [`ARQUITETURA.md`](ARQUITETURA.md)).

### 3.2 `egm96-universal` (~2,7 MB, sempre lazy)

O EGM96 embute a grade global da NGA e responde por um chunk de aproximadamente 2,7 MB. Ele só é importado quando o usuário escolhe EGM96; nunca entra no caminho crítico nem no primeiro carregamento. O chunk é precacheado (dentro do limite de 4 MiB do Workbox) para funcionar offline depois da primeira visita.

### 3.3 `react-leaflet` sob Hippocratic-2.1

O `react-leaflet` 5 está sob **Hippocratic-2.1**, que não é uma licença aprovada pela OSI. Há uma **pendência jurídica registrada** sobre o uso/distribuição; ela **não** é decidida neste documento. Por isso o Dependabot ignora atualizações de `react-leaflet` até que a decisão seja tomada e registrada aqui.

### 3.4 `leaflet-draw` e `leaflet.markercluster`: duas situações diferentes

As duas libs são plugins do Leaflet 1.9, mas não estão na mesma situação e não devem ser descritas juntas:

- **`leaflet-draw 1.0.4`** (out/2018) continua funcionando com o Leaflet 1.9 e não teve release nova desde então, mas é candidata a substituição se surgir incompatibilidade.
- **`leaflet.markercluster 1.5.3`** está pinado em `^1.5.3` (última release da linha 1.x, out/2021), porém **o projeto voltou a publicar**: `2.0.0-beta.1` (2026-11-04), `2.0.0-beta.2` (2026-11-13) e **`2.0.0` em 2026-11-25**. O major **não foi adotado** ainda porque é major (quebra de API) e precisa ser avaliado junto de `react-leaflet-cluster` 4, o wrapper que o app usa. **O Dependabot vai abrir esse PR de major** — `leaflet.markercluster` não está na lista de `ignore` do `.github/dependabot.yml` — e mantê-lo fechado é uma decisão consciente, revisada quando `react-leaflet-cluster` acompanhar, não um pacote esquecido.

`leaflet-draw` é um IIFE de efeito colateral (registra `L.Draw`/`L.Draw.Event` no global `L`) sem export ESM; `react-leaflet-draw` faz `import Draw from 'leaflet-draw'`. Em vez de ligar `shimMissingExports` global, o `vite.config.ts` aliasa apenas `^leaflet-draw$` para `src/shims/leaflet-draw.ts`, que reexporta `L.Draw`. O `^...$` preserva a resolução de `leaflet-draw/dist/leaflet.draw.css`.

## 4. Como auditar

```bash
npm outdated          # versões disponíveis vs instaladas (exceto xlsx, por URL)
npm audit             # advisories do registry
npm ls                # árvore instalada e conflitos/UNMET
npm run check:bundle  # orçamento e invariantes offline sobre dist/
npm run check:version # consistência de versão para release
```

`npm audit` é a fonte para advisories; `check:bundle` é a fonte para regressões de tamanho ou carregamento offline. Nenhum dos dois substitui o outro.

## 5. Advisories aceitos (2026-12-02)

`npm audit` reporta **4 advisories moderados, todos de build-time**, na cadeia `vite-plugin-pwa@2.0.0 → workbox-build@7.4.1`:

| Advisory                                                                 | Pacote afetado     | Exposição                                           |
| ------------------------------------------------------------------------ | ------------------ | --------------------------------------------------- |
| [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) | `glob@11.1.0`      | Apenas geração do service worker no build           |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | `minimatch@10.2.6` | Apenas glob de arquivos no build                    |
| [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) | `minimatch@10.2.6` | Apenas glob de arquivos no build                    |
| `vite-plugin-pwa` (via `workbox-build`)                                  | PWA build          | Nenhum código dessas libs vai para o bundle do site |

Aceitos porque não há exposição em runtime: o Workbox roda no processo de build, não no navegador do usuário. O `npm audit` sugere `vite-plugin-pwa@1.1.0` como "fix", mas isso é um downgrade de major e não corrige a cadeia; a atualização será reavaliada quando o Workbox publicar uma versão corrigida. Registrar a data ao revisitar esta tabela.
