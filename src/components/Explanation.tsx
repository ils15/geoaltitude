import React from 'react';
import { Satellite, Mountain, BookOpen, ShieldCheck, Sparkles, Zap, Globe } from 'lucide-react';

export function Explanation() {
  return (
    <div className="space-y-8 max-w-5xl mx-auto pb-20">
      {/* Header Section */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-xl border border-slate-200 dark:border-slate-800 p-10 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-ibge-blue/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2"></div>

        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-6">
            <div className="bg-ibge-blue p-2.5 rounded-2xl">
              <BookOpen className="w-6 h-6 text-white" />
            </div>
            <h2 className="text-3xl font-black tracking-tight text-slate-900 dark:text-white">
              Documentação Técnica & Geodésia
            </h2>
          </div>

          <p className="text-slate-600 dark:text-slate-300 mb-10 leading-relaxed text-xl max-w-3xl">
            O OpenGeoaltitude utiliza o modelo{' '}
            <strong className="text-ibge-blue dark:text-ibge-light-blue">hgeoHNOR2025</strong>, o quase-geoide oficial
            do Sistema Geodésico Brasileiro (SGB), em vigor desde 30/11/2026. Esta tecnologia permite a determinação da
            altitude física (altitude normal) a partir de coordenadas espaciais.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-12">
            <div className="space-y-6">
              <h3 className="text-lg font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                <Satellite className="w-5 h-5 text-ibge-blue" />
                Referencial Matemático (SIRGAS2000)
              </h3>
              <p className="text-slate-600 dark:text-slate-400 text-sm leading-relaxed">
                As medições efetuadas por GNSS são referenciadas a um elipsoide (modelo matemático), resultando na{' '}
                <strong>Altitude Geométrica (h)</strong>. Este valor não reflete a realidade física da gravidade e não
                deve ser usado em projetos de engenharia hidráulica ou saneamento.
              </p>
            </div>
            <div className="space-y-6">
              <h3 className="text-lg font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                <Mountain className="w-5 h-5 text-ibge-green" />
                Referencial Físico (Quase-geoide)
              </h3>
              <p className="text-slate-600 dark:text-slate-400 text-sm leading-relaxed">
                A <strong>Altitude Normal (H)</strong> é a distância contada ao longo da linha vertical entre o ponto e
                o quase-geoide. No Brasil, as altitudes normais são referidas à <strong>REALT-2018</strong>, com
                realizações DVB-I (Imbituba/SC) e DVB-S (Santana/AP) conforme o modelo do ponto.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Formula & Calculation Section */}
      <div className="bg-slate-900 dark:bg-black rounded-3xl p-10 border border-slate-800 shadow-2xl">
        <div className="flex flex-col lg:flex-row items-center gap-12">
          <div className="flex-1 text-center lg:text-left">
            <span className="text-ibge-gold font-bold uppercase tracking-[0.2em] text-xs mb-3 block">
              Equação de Redução Geodética
            </span>
            <div className="text-5xl md:text-7xl font-mono font-black text-white mb-6 tracking-tighter">H = h - N</div>
            <p className="text-slate-400 text-sm max-w-md">
              A conversão subtrai a <strong>Ondulação (N)</strong> da leitura bruta do GPS. O OpenGeoaltitude automatiza
              este cálculo consultando as grades de alta resolução do IBGE.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 w-full lg:w-3/5">
            <MetricCard label="H" sub="Normal" color="border-ibge-green" />
            <MetricCard label="h" sub="Geométrica" color="border-ibge-blue" />
            <MetricCard label="N" sub="Ondulação" color="border-ibge-gold" />
          </div>
        </div>
      </div>

      {/* Tutorial de demonstração */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 border border-ibge-green/30 dark:border-ibge-green/40 shadow-sm">
        <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-6 flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-ibge-green" />
          Tutorial: experimente em 1 minuto
        </h3>
        <ol className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
          <li className="flex gap-3">
            <span className="shrink-0 w-6 h-6 rounded-full bg-ibge-green/10 text-ibge-green font-bold flex items-center justify-center text-xs">
              1
            </span>
            <p>
              Na aba <strong>Lote (CSV)</strong>, clique em{' '}
              <strong className="text-ibge-green">“Usar dados de exemplo”</strong>. São 13 pontos pelo Brasil — do Pão
              de Açúcar ao Pico da Neblina — com altitude elipsoidal (h) do GPS. Preferir o arquivo?{' '}
              <a
                href="exemplos/geoalt_demo.csv"
                download
                className="text-ibge-blue dark:text-ibge-light-blue font-medium hover:underline"
              >
                Baixe o CSV de exemplo
              </a>{' '}
              e envie manualmente.
            </p>
          </li>
          <li className="flex gap-3">
            <span className="shrink-0 w-6 h-6 rounded-full bg-ibge-green/10 text-ibge-green font-bold flex items-center justify-center text-xs">
              2
            </span>
            <p>
              Confirme o mapeamento das colunas e clique em <strong>Processar Agora</strong>. O app consulta o modelo
              geoidal <strong>hgeoHNOR</strong> do IBGE em lote e calcula <strong>H = h − N</strong> ponto a ponto.
            </p>
          </li>
          <li className="flex gap-3">
            <span className="shrink-0 w-6 h-6 rounded-full bg-ibge-green/10 text-ibge-green font-bold flex items-center justify-center text-xs">
              3
            </span>
            <p>
              Explore os resultados: mapa com cores por altitude, perfil altimétrico, superfície 3D e exportação em
              CSV/KML/<strong>DXF em UTM</strong>. No mapa, use as ferramentas de desenho para medir distâncias e áreas.
            </p>
          </li>
          <li className="flex gap-3">
            <span className="shrink-0 w-6 h-6 rounded-full bg-ibge-green/10 text-ibge-green font-bold flex items-center justify-center text-xs">
              4
            </span>
            <p>
              Na aba <strong>Conversões</strong>, teste UTM ↔ geográficas, transformação de datums e unidades — tudo
              offline, validado por testes contra o PROJ.
            </p>
          </li>
        </ol>
        <div className="mt-6 p-4 bg-ibge-blue/5 dark:bg-ibge-blue/10 rounded-xl border border-ibge-blue/20 text-xs text-slate-600 dark:text-slate-300">
          <strong className="text-ibge-blue dark:text-ibge-light-blue">Repare no exemplo:</strong> em Belém o h
          elipsoidal fica <strong>negativo</strong> (−17,74 m, porque N ≈ −25,7 m na foz do Amazonas), já em Curitiba e
          Porto Alegre N é <strong>positivo</strong> (+4 a +5 m) — e o Pico da Neblina, no oeste do Amazonas, é coberto
          pela grade de 2025 e retorna valor numérico onde a grade antiga exigia uma fonte suplementar.
        </div>
      </div>

      {/* Estudo comparativo + referências */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 border border-slate-200 dark:border-slate-800 shadow-sm">
          <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-5 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-ibge-blue" />
            Como se compara aos sistemas existentes
          </h3>
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
            <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800">
              <p className="font-bold text-slate-800 dark:text-slate-100">hgeoHNOR2025 (IBGE)</p>
              <p className="text-xs mt-1 text-slate-500 dark:text-slate-400">
                Oficial brasileiro, modelagem por quase-geoide com spline bicúbica. Aqui: a mesma fonte oficial via API,
                em lote (100 pontos por chamada) e direto no navegador.
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800">
              <p className="font-bold text-slate-800 dark:text-slate-100">GeoidEval / GeographicLib (NGA)</p>
              <p className="text-xs mt-1 text-slate-500 dark:text-slate-400">
                Referência global para EGM96/EGM2008, ponto único via CLI/CGI. Aqui: os mesmos modelos avaliados
                localmente, integrados ao cálculo H = h − N e ao lote.
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800">
              <p className="font-bold text-slate-800 dark:text-slate-100">PROJ / EPSG / ITRF (IGN)</p>
              <p className="text-xs mt-1 text-slate-500 dark:text-slate-400">
                Núcleos de referência mundiais para projeções e datums. Aqui: UTM/LTM/ECEF/datums implementados no
                núcleo próprio e validados por testes contra o PROJ em vetores de referência.
              </p>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <strong className="text-ibge-blue dark:text-ibge-light-blue">Diferenciais:</strong> multi-modelo com
              comparação lado a lado, processamento em lote, DEM aberto, operação offline (PWA), open source e validado
              por testes automatizados.
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 border border-slate-200 dark:border-slate-800 shadow-sm">
          <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-5 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-ibge-green" />
            Referências
          </h3>
          <ul className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
            <li>
              <a
                href="https://servicodados.ibge.gov.br/api/docs/hgeohnor?versao=1"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-ibge-blue dark:text-ibge-light-blue hover:underline"
              >
                API hgeoHNOR — IBGE ↗
              </a>
              <span className="block text-slate-400 dark:text-slate-500 mt-0.5">
                Quase-geoide oficial hgeoHNOR2025, altitude normal REALT-2018 (DVB-I/DVB-S).
              </span>
            </li>
            <li>
              <a
                href="https://earth-info.nga.mil/#/geospatial-information/gravity-geoid"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-ibge-blue dark:text-ibge-light-blue hover:underline"
              >
                EGM96 e EGM2008 — NGA ↗
              </a>
              <span className="block text-slate-400 dark:text-slate-500 mt-0.5">
                Modelos globais abertos (grids 15′ e 5′/10′) avaliados no navegador.
              </span>
            </li>
            <li>
              <a
                href="https://geographiclib.sourceforge.io/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-ibge-blue dark:text-ibge-light-blue hover:underline"
              >
                GeographicLib / GeoidEval ↗
              </a>
              <span className="block text-slate-400 dark:text-slate-500 mt-0.5">
                Âncoras independentes usadas nos testes dos modelos globais.
              </span>
            </li>
            <li>
              <a
                href="https://proj.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-ibge-blue dark:text-ibge-light-blue hover:underline"
              >
                PROJ / EPSG ↗
              </a>
              <span className="block text-slate-400 dark:text-slate-500 mt-0.5">
                Parâmetros de datum (SAD69, Córrego Alegre, ITRF) e vetores de validação UTM/LTM/ECEF.
              </span>
            </li>
            <li>
              <a
                href="https://geoftp.ibge.gov.br/metodos_e_outros_documentos_de_referencia/normas/rpr_01_2015_sirgas2000.pdf"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-ibge-blue dark:text-ibge-light-blue hover:underline"
              >
                R.PR 01/2015 — IBGE ↗
              </a>
              <span className="block text-slate-400 dark:text-slate-500 mt-0.5">
                Transformação oficial para SIRGAS2000 (grades CA61/CA7072/SAD69) e REALT-2018.
              </span>
            </li>
          </ul>
        </div>
      </div>

      {/* Technical Specs & Privacy */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-3xl p-8 border border-slate-200 dark:border-slate-800 shadow-sm">
          <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-6 flex items-center gap-2">
            <Globe className="w-5 h-5 text-ibge-blue" />
            Especificações Técnicas
          </h3>
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-400">
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">Modelo Principal</span>
              <span className="font-mono text-ibge-blue">hgeoHNOR2025</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">Datum de Referência</span>
              <span className="font-mono text-ibge-blue">SIRGAS2000 / WGS84</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">Datum vertical</span>
              <span className="font-mono text-ibge-blue">DVB-I (Imbituba/SC) / DVB-S (Santana/AP)</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">Realização Vertical</span>
              <span className="font-mono text-ibge-blue">REALT-2018 (DVB-I / DVB-S)</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">Consulta em lote</span>
              <span className="font-mono text-ibge-blue">GET /hgeohnor/pontos (lotes de 100, 750 ms)</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">Modelo global alternativo</span>
              <span className="font-mono text-ibge-blue">EGM96 (NGA, no navegador)</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">Sistemas abertos</span>
              <span className="font-mono text-ibge-blue">Open-Meteo DEM · Nominatim/OSM</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">Datums suportados</span>
              <span className="font-mono text-ibge-blue">SIRGAS2000 · WGS84 · SAD69(96) · SAD69 clássico</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="font-medium">API Provider</span>
              <span className="font-mono text-ibge-blue">IBGE Service v1</span>
            </div>
          </div>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800/50 rounded-3xl p-8 border border-slate-200 dark:border-slate-700 shadow-sm">
          <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-6 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-ibge-green" />
            Privacidade
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-6">
            O OpenGeoaltitude opera sob uma política de <strong>Retenção Zero</strong>. Suas coordenadas e arquivos CSV
            são processados de forma efêmera. Nenhuma informação de projeto é armazenada em nossos bancos de dados após
            o processamento.
          </p>
          <div className="flex items-center gap-2 text-[10px] font-bold text-ibge-blue uppercase tracking-wider mb-3">
            <Zap className="w-3 h-3" />
            100% Client-Side Ready
          </div>
          <div className="p-3 bg-ibge-green/5 dark:bg-ibge-green/10 rounded-xl border border-ibge-green/20 text-xs text-slate-600 dark:text-slate-300">
            <strong className="text-ibge-green">Instale no celular:</strong> abra o menu do navegador (Chrome/Safari) e
            toque em <em>“Instalar app”</em> ou <em>“Adicionar à tela de início”</em>. Depois da primeira visita, o
            OpenGeoaltitude abre offline — os conversores e o modelo global EGM96 funcionam sem internet.
          </div>
        </div>
      </div>
    </div>
  );
}

function MetricCard({ label, sub, color }: { label: string; sub: string; color: string }) {
  return (
    <div className={`bg-white/5 dark:bg-white/5 border-2 ${color} p-6 rounded-2xl text-center backdrop-blur-sm`}>
      <span className="text-3xl font-black text-white block mb-1">{label}</span>
      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-widest">{sub}</span>
    </div>
  );
}
