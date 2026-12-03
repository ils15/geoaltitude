import React from 'react';
import { HgeoResult } from '../lib/api';
import { StatsDashboard } from './StatsDashboard';
import { ReportButton } from './ReportButton';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Download, Map as MapIcon, Table2, Layers, X, Loader2, RefreshCw } from 'lucide-react';
import Papa from 'papaparse';
import { toast } from 'react-hot-toast';
import { decToDms, geographicToUTM, formatUTM, geodeticToEcef } from '../lib/geodesy';
import { downloadText } from '../lib/export';
import { FitBoundsControl } from './FitBoundsControl';
import { CopyChip } from './CopyChip';
import { GeoidOriginBadge } from './GeoidOriginBadge';
import { exportProjectFile, parseProjectFile, buildShareHash } from '../lib/project';
import { FolderOpen, Save, Share2 } from 'lucide-react';
import { Globe2 } from 'lucide-react';
import {
  ALTITUDE_NORMAL_LABEL,
  ONDULACAO_LABEL,
  ONDULACAO_SUBTITLE,
  altitudeNormalSubtitle,
  formatUncertainty,
  provenanceLine,
} from '../lib/altimetryLabels';
import { isLegacyReprocessable } from '../lib/hgeoModel';
import { reprocessResults } from '../lib/reprocess';

const SkeletonRow = () => (
  <tr className="animate-pulse border-b border-slate-100 dark:border-slate-800/50">
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-16"></div>
    </td>
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-16"></div>
    </td>
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-16"></div>
    </td>
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-20"></div>
    </td>
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-20"></div>
    </td>
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-32"></div>
    </td>
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-12"></div>
    </td>
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-16"></div>
    </td>
    <td className="px-6 py-4">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-16"></div>
    </td>
  </tr>
);

// Fix Leaflet icon issue
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

function formatCoordinate(rawValue: string, isLatitude: boolean) {
  const numeric = Number.parseFloat(rawValue);
  if (!Number.isFinite(numeric)) {
    return { decimal: rawValue, dms: '-' };
  }

  return {
    decimal: numeric.toFixed(6),
    dms: decToDms(numeric, isLatitude),
  };
}

function splitAddress(address?: string) {
  if (!address) {
    return { summary: '-', full: '' };
  }

  const cleanParts = address
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  return {
    summary: cleanParts.slice(0, 2).join(', ') || address,
    full: cleanParts.join(', '),
  };
}

export function ResultsView({
  results,
  onResultsChange,
}: {
  results: HgeoResult[];
  onResultsChange?: (results: HgeoResult[]) => void;
}) {
  const [view, setView] = React.useState<'table' | 'map'>('table');
  const [addressModal, setAddressModal] = React.useState<{ title: string; full: string } | null>(null);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [reprocessing, setReprocessing] = React.useState(false);
  const [reprocessReport, setReprocessReport] = React.useState<{
    forResults: HgeoResult[];
    atualizados: number;
    foraDaGrade: number;
    falhas: number;
  } | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const rowsPerPage = 15;

  // Reset de paginação/modal quando muda o conjunto de resultados
  // (padrão oficial de ajuste de estado durante o render)
  const [prevResults, setPrevResults] = React.useState(results);
  if (prevResults !== results) {
    setPrevResults(results);
    setCurrentPage(1);
    setAddressModal(null);
  }

  React.useEffect(() => {
    if (!addressModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddressModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addressModal]);

  if (results.length === 0) return null;

  const totalPages = Math.max(1, Math.ceil(results.length / rowsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * rowsPerPage;
  const paginatedResults = results.slice(startIdx, startIdx + rowsPerPage);

  const centerLat = results.reduce((acc, curr) => acc + parseFloat(curr.lat), 0) / results.length;
  const centerLon = results.reduce((acc, curr) => acc + parseFloat(curr.long), 0) / results.length;
  const resultCoords = results.map((r) => [parseFloat(r.lat), parseFloat(r.long)] as [number, number]);

  const openProjectFile = async (file: File) => {
    try {
      const results = parseProjectFile(await file.text());
      onResultsChange?.(results);
      toast.success(`Projeto carregado: ${results.length} ponto(s).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao abrir o projeto.');
    }
  };

  const shareUrl = async () => {
    const hash = await buildShareHash(results);
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    void navigator.clipboard.writeText(url);
    toast.success('Link da sessão copiado para a área de transferência!');
  };

  const downloadResults = () => {
    const csv = Papa.unparse(results);
    downloadText(csv, `resultados_geoaltitude_${new Date().getTime()}.csv`, 'text/csv;charset=utf-8;');
    toast.success('Arquivo CSV exportado com sucesso!');
  };

  const singleResultWithH = results.length === 1 && results[0].h !== undefined ? results[0] : null;

  // Legado reconsultável = resultado sem o modelo atual (2025) e que não é
  // `fora_grid`: cobertura nunca resolveria, então não entra no banner nem no
  // reprocessamento (inclui importados/históricos com essa sentinela).
  const legacyCount = results.filter((res) => isLegacyReprocessable(res.modelo)).length;

  const handleReprocess = async () => {
    if (reprocessing || legacyCount === 0) return;
    setReprocessing(true);
    setReprocessReport(null);
    try {
      const outcome = await reprocessResults(results);
      setReprocessReport({
        forResults: outcome.results,
        atualizados: outcome.atualizados,
        foraDaGrade: outcome.foraDaGrade,
        falhas: outcome.falhas,
      });
      onResultsChange?.(outcome.results);
      if (outcome.atualizados > 0) {
        const notaFora = outcome.foraDaGrade > 0 ? ` · ${outcome.foraDaGrade} fora da grade (mantidos)` : '';
        const notaFalhas = outcome.falhas > 0 ? ` · ${outcome.falhas} com falha (mantidos)` : '';
        toast.success(
          `Reprocessados ${outcome.atualizados} ponto(s) com o modelo hgeoHNOR 2025${notaFora}${notaFalhas}.`
        );
      } else if (outcome.falhas > 0) {
        toast.error(`Nenhum ponto pôde ser reprocessado: ${outcome.falhas} falha(s) de consulta.`);
      } else {
        toast.error('Nenhum ponto pôde ser reprocessado: fora da grade do modelo atual.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao reprocessar com o modelo atual.');
    } finally {
      setReprocessing(false);
    }
  };

  return (
    <div
      id="report-content"
      className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden transition-colors duration-200"
    >
      <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Resultados ({results.length})</h2>
        <div className="flex items-center gap-4">
          <input
            type="file"
            accept=".geoalt.json"
            className="hidden"
            ref={fileInputRef}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void openProjectFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Abrir projeto (.geoalt.json)"
            aria-label="Abrir projeto"
            className="p-2 text-slate-500 dark:text-slate-400 hover:text-ibge-blue dark:hover:text-ibge-light-blue hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <FolderOpen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => exportProjectFile(results)}
            title="Salvar projeto (.geoalt.json)"
            aria-label="Salvar projeto"
            className="p-2 text-slate-500 dark:text-slate-400 hover:text-ibge-blue dark:hover:text-ibge-light-blue hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <Save className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void shareUrl()}
            title="Copiar link compartilhável da sessão"
            aria-label="Copiar link compartilhável"
            className="p-2 text-slate-500 dark:text-slate-400 hover:text-ibge-blue dark:hover:text-ibge-light-blue hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <Share2 className="w-4 h-4" />
          </button>
          <ReportButton results={results} />
          <button
            onClick={downloadResults}
            className="flex items-center gap-2 px-3 py-1.5 bg-white dark:bg-slate-800 text-ibge-blue dark:text-ibge-light-blue border border-ibge-blue/20 dark:border-ibge-blue/50 hover:bg-ibge-blue/5 dark:hover:bg-ibge-blue/10 rounded-lg text-sm font-medium transition-all duration-200 cursor-pointer shadow-sm active:scale-95"
          >
            <Download className="w-4 h-4" />
            <span className="hidden sm:inline">Exportar CSV</span>
          </button>
          <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg transition-colors duration-200">
            <button
              onClick={() => setView('table')}
              className={`p-1.5 rounded-md transition-colors ${
                view === 'table'
                  ? 'bg-white dark:bg-slate-700 text-ibge-blue dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Ver Tabela"
              aria-label="Ver Tabela"
              aria-pressed={view === 'table'}
            >
              <Table2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => setView('map')}
              className={`p-1.5 rounded-md transition-colors ${
                view === 'map'
                  ? 'bg-white dark:bg-slate-700 text-ibge-blue dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Ver Mapa"
              aria-label="Ver Mapa"
              aria-pressed={view === 'map'}
            >
              <MapIcon className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {legacyCount > 0 && (
        <div
          role="status"
          aria-live="polite"
          data-testid="legacy-banner"
          className="mx-6 mt-4 flex flex-col gap-3 rounded-xl border border-amber-300/80 bg-amber-50 px-4 py-3 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2">
            <RefreshCw className={`mt-0.5 h-4 w-4 shrink-0 ${reprocessing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold">Resultados de modelo anterior — reprocessar</p>
              <p className="text-xs text-amber-800 dark:text-amber-200">
                {reprocessing
                  ? `Reprocessando ${legacyCount} ponto(s) com o modelo hgeoHNOR 2025…`
                  : `${legacyCount} de ${results.length} resultado(s) sem o modelo hgeoHNOR 2025. Os valores atuais são preservados até a nova consulta.`}
                {reprocessReport && reprocessReport.forResults === results && (
                  <span data-testid="reprocess-report">
                    {' '}
                    Atualizados: {reprocessReport.atualizados} · fora da grade: {reprocessReport.foraDaGrade}
                    {reprocessReport.falhas > 0 ? ` · falhas: ${reprocessReport.falhas}` : ''}.
                  </span>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleReprocess()}
            disabled={reprocessing}
            aria-label={`Reprocessar ${legacyCount} resultado(s) com o modelo atual hgeoHNOR 2025`}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-amber-700 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-amber-500 dark:text-slate-900 dark:hover:bg-amber-400 dark:focus-visible:ring-amber-300 dark:focus-visible:ring-offset-slate-900"
          >
            {reprocessing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            {reprocessing ? 'Reprocessando…' : 'Reprocessar com modelo atual'}
          </button>
        </div>
      )}

      {results.length === 1 && (
        <p className="px-6 pt-4 text-[11px] text-slate-500 dark:text-slate-400" data-testid="provenance">
          {provenanceLine(results[0])}
        </p>
      )}

      {results.length > 1 && (
        <div className="p-6 border-b border-slate-200 dark:border-slate-800">
          <StatsDashboard results={results} />
        </div>
      )}

      {singleResultWithH && (
        <div className="p-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
            <Layers className="w-4 h-4 text-ibge-light-blue" />
            Comparação de Altitudes
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
            <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mb-1">Altitude Geométrica (h)</p>
              <p className="text-2xl font-bold text-slate-900 dark:text-white">
                {singleResultWithH.h?.toFixed(3)} <span className="text-sm font-normal text-slate-500">m</span>
              </p>
              <p className="text-xs text-slate-400 mt-1">Referência: Elipsoide</p>
            </div>
            <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mb-1">{ONDULACAO_LABEL}</p>
              <p className="text-2xl font-bold text-ibge-blue dark:text-ibge-light-blue">
                {singleResultWithH.fator_conversao} <span className="text-sm font-normal text-ibge-light-blue">m</span>
              </p>
              <p className="text-xs text-slate-400 mt-1">{ONDULACAO_SUBTITLE}</p>
              <p className="text-[11px] text-slate-400">Modelo: {singleResultWithH.modelo}</p>
            </div>
            <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-ibge-green/30 dark:border-ibge-green/50 shadow-sm relative overflow-hidden">
              <div className="absolute top-0 right-0 w-16 h-16 bg-ibge-green/20 dark:bg-ibge-green/30 rounded-bl-full -mr-8 -mt-8 z-0"></div>
              <div className="relative z-10">
                <p className="text-xs text-ibge-green dark:text-ibge-green font-medium mb-1 flex items-center gap-1.5 flex-wrap">
                  {ALTITUDE_NORMAL_LABEL}
                  <GeoidOriginBadge
                    fonte={singleResultWithH.geoid_fonte}
                    gradeVersao={singleResultWithH.grade_versao}
                  />
                </p>
                <p className="text-2xl font-bold text-ibge-green dark:text-ibge-green">
                  {singleResultWithH.H?.toFixed(3)} <span className="text-sm font-normal text-ibge-green">m</span>
                </p>
                <p className="text-xs text-ibge-green/80 dark:text-ibge-green/80 mt-1">
                  {altitudeNormalSubtitle(singleResultWithH.modelo)}
                </p>
                {singleResultWithH.h_estimada === 'DEM' && (
                  <p className="text-[11px] font-semibold text-ibge-gold mt-1">
                    H estimada (h de DEM) — não é medida GNSS
                  </p>
                )}
              </div>
            </div>
          </div>

          {singleResultWithH.N_egm96 !== undefined && (
            <div className="mb-6 p-4 bg-ibge-gold/10 dark:bg-ibge-gold/5 border border-ibge-gold/40 rounded-xl text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-6 gap-y-1">
              <span className="font-bold text-ibge-gold uppercase tracking-wider text-[10px]">
                Comparação com o modelo global (EGM96, offline):
              </span>
              <span>
                N = <span className="font-mono font-bold">{singleResultWithH.N_egm96.toFixed(3)} m</span>
              </span>
              <span>
                H = <span className="font-mono font-bold">{(singleResultWithH.H_egm96 ?? 0).toFixed(3)} m</span>
              </span>
              {singleResultWithH.H !== undefined && singleResultWithH.H_egm96 !== undefined && (
                <span>
                  ΔH vs hgeoHNOR:{' '}
                  <span className="font-mono font-bold">
                    {(singleResultWithH.H_egm96 - singleResultWithH.H).toFixed(3)} m
                  </span>
                </span>
              )}
            </div>
          )}

          {/* Graphic Schematic */}
          <div className="relative h-48 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center p-4">
            <div className="relative w-full max-w-md h-full flex flex-col justify-center">
              {/* Superfície Terrestre */}
              <div className="absolute top-[20%] left-0 w-full border-t-2 border-ibge-green border-dashed"></div>
              <span className="absolute top-[10%] left-2 text-xs font-medium text-ibge-green">
                Superfície Terrestre (Ponto)
              </span>

              {/* Geóide */}
              <div className="absolute top-[50%] left-0 w-full border-t-2 border-ibge-light-blue"></div>
              <span className="absolute top-[40%] left-2 text-xs font-medium text-ibge-light-blue">
                Quase-geoide (referência)
              </span>

              {/* Elipsoide */}
              <div className="absolute top-[80%] left-0 w-full border-t-2 border-slate-400"></div>
              <span className="absolute top-[70%] left-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                Elipsoide
              </span>

              {/* Setas e Valores */}
              <div className="absolute left-1/2 -translate-x-1/2 h-full w-px">
                {/* h (Elipsoide até Superfície) */}
                <div className="absolute top-[20%] bottom-[20%] left-8 w-px bg-slate-400 flex items-center justify-center">
                  <div className="w-2 h-px bg-slate-400 absolute top-0"></div>
                  <div className="w-2 h-px bg-slate-400 absolute bottom-0"></div>
                  <span className="bg-white dark:bg-slate-800 px-1 text-xs font-bold text-slate-600 dark:text-slate-300">
                    h = {singleResultWithH.h?.toFixed(2)}m
                  </span>
                </div>

                {/* H (Geóide até Superfície) */}
                <div className="absolute top-[20%] bottom-[50%] -left-8 w-px bg-ibge-green flex items-center justify-center">
                  <div className="w-2 h-px bg-ibge-green absolute top-0"></div>
                  <div className="w-2 h-px bg-ibge-green absolute bottom-0"></div>
                  <span className="bg-white dark:bg-slate-800 px-1 text-xs font-bold text-ibge-green">
                    H = {singleResultWithH.H?.toFixed(2)}m
                  </span>
                </div>

                {/* N (Elipsoide até Geóide) */}
                <div className="absolute top-[50%] bottom-[20%] -left-8 w-px bg-ibge-blue flex items-center justify-center">
                  <div className="w-2 h-px bg-ibge-blue absolute top-0"></div>
                  <div className="w-2 h-px bg-ibge-blue absolute bottom-0"></div>
                  <span className="bg-white dark:bg-slate-800 px-1 text-xs font-bold text-ibge-blue">
                    N = {singleResultWithH.fator_conversao}m
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {results.length === 1 &&
        (() => {
          const r0 = results[0];
          const lat0 = parseFloat(r0.lat);
          const lon0 = parseFloat(r0.long);
          const utm = geographicToUTM(lat0, lon0);
          const ecef = geodeticToEcef(lat0, lon0);
          const rows: Array<[string, string, string]> = [
            ['Decimais', `${lat0.toFixed(7)}°, ${lon0.toFixed(7)}°`, `${lat0.toFixed(7)}, ${lon0.toFixed(7)}`],
            [
              'GMS',
              `${decToDms(lat0, true)} / ${decToDms(lon0, false)}`,
              `${decToDms(lat0, true)} / ${decToDms(lon0, false)}`,
            ],
            ['UTM', formatUTM(utm, 3), formatUTM(utm, 3)],
            [
              'ECEF (m)',
              `X ${ecef.x.toFixed(3)}, Y ${ecef.y.toFixed(3)}, Z ${ecef.z.toFixed(3)}`,
              `${ecef.x.toFixed(3)}, ${ecef.y.toFixed(3)}, ${ecef.z.toFixed(3)}`,
            ],
          ];
          return (
            <div className="p-6 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
                <Globe2 className="w-4 h-4 text-ibge-blue" />
                Coordenadas do ponto em outros sistemas
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {rows.map(([label, value, copyText]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-100 dark:border-slate-800"
                  >
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-medium shrink-0">{label}</span>
                    <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-100 break-all text-right">
                      {value}
                    </span>
                    <CopyChip text={copyText} label={`Copiar ${label}`} />
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
                UTM no fuso do ponto (WGS84 ≈ SIRGAS2000). Conversões do mesmo núcleo validado contra o PROJ.
              </p>
            </div>
          );
        })()}

      {view === 'table' ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-900 dark:text-white font-medium border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-6 py-3">Latitude (Dec / GMS)</th>
                <th className="px-6 py-3">Longitude (Dec / GMS)</th>
                <th className="px-6 py-3">Altitude (h)</th>
                <th className="px-6 py-3">{ONDULACAO_LABEL}</th>
                <th className="px-6 py-3">{ALTITUDE_NORMAL_LABEL}</th>
                <th className="px-6 py-3">Endereço</th>
                <th className="px-6 py-3">Incerteza (m)</th>
                <th className="px-6 py-3">Modelo</th>
                <th className="px-6 py-3">Fonte</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {results.length === 0 ? (
                <>
                  <SkeletonRow />
                  <SkeletonRow />
                  <SkeletonRow />
                </>
              ) : (
                paginatedResults.map((res, idx) => (
                  <tr key={startIdx + idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                    {(() => {
                      const latDisplay = formatCoordinate(res.lat, true);
                      const lonDisplay = formatCoordinate(res.long, false);
                      const addressDisplay = splitAddress(res.address);
                      const rowLabel = `Ponto ${startIdx + idx + 1}`;

                      return (
                        <>
                          <td className="px-6 py-3 font-mono text-xs">
                            <p>{latDisplay.decimal}°</p>
                            <p className="text-[11px] text-slate-400 dark:text-slate-500">{latDisplay.dms}</p>
                          </td>
                          <td className="px-6 py-3 font-mono text-xs">
                            <p>{lonDisplay.decimal}°</p>
                            <p className="text-[11px] text-slate-400 dark:text-slate-500">{lonDisplay.dms}</p>
                          </td>
                          <td className="px-6 py-3 font-mono text-xs">
                            {res.h !== undefined ? `${res.h.toFixed(3)}m` : '-'}
                          </td>
                          <td className="px-6 py-3 font-medium text-ibge-blue dark:text-ibge-light-blue">
                            {res.fator_conversao}
                            {typeof res.fator_conversao === 'number' ? 'm' : ''}
                          </td>
                          <td className="px-6 py-3 font-mono text-xs font-medium text-ibge-green">
                            {res.H !== undefined ? `${res.H.toFixed(3)}m` : '-'}
                          </td>
                          <td className="px-6 py-3 text-xs max-w-md align-top">
                            <div className="flex items-center gap-2 min-w-0">
                              <p
                                className="font-medium text-slate-800 dark:text-slate-200 truncate"
                                title={addressDisplay.summary}
                              >
                                {addressDisplay.summary}
                              </p>
                              {addressDisplay.full && addressDisplay.full !== '-' && (
                                <button
                                  type="button"
                                  onClick={() => setAddressModal({ title: rowLabel, full: addressDisplay.full })}
                                  className="text-[11px] text-ibge-blue dark:text-ibge-light-blue hover:underline shrink-0"
                                >
                                  abrir
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-3">
                            {formatUncertainty(res.incerteza) ?? (
                              <>
                                {res.incerteza}
                                {typeof res.incerteza === 'number' ? 'm' : ''}
                              </>
                            )}
                          </td>
                          <td className="px-6 py-3 text-xs">{res.modelo}</td>
                          <td className="px-6 py-3">
                            {res.geoid_fonte ? (
                              <GeoidOriginBadge fonte={res.geoid_fonte} gradeVersao={res.grade_versao} />
                            ) : (
                              <span
                                className="text-xs text-slate-400 dark:text-slate-500"
                                title="Origem não registrada"
                              >
                                —
                              </span>
                            )}
                          </td>
                        </>
                      );
                    })()}
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {results.length > rowsPerPage && (
            <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Mostrando {startIdx + 1}-{Math.min(startIdx + rowsPerPage, results.length)} de {results.length}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage === 1}
                  onClick={() => setCurrentPage(Math.max(1, safePage - 1))}
                  className="px-2.5 py-1 text-xs rounded border border-slate-300 dark:border-slate-600 disabled:opacity-40"
                >
                  Anterior
                </button>
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  {safePage}/{totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage === totalPages}
                  onClick={() => setCurrentPage(Math.min(totalPages, safePage + 1))}
                  className="px-2.5 py-1 text-xs rounded border border-slate-300 dark:border-slate-600 disabled:opacity-40"
                >
                  Próxima
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="h-[500px] w-full relative z-0">
          <MapContainer
            center={[centerLat, centerLon]}
            zoom={results.length === 1 ? 13 : 5}
            style={{ height: '100%', width: '100%' }}
          >
            <FitBoundsControl coords={resultCoords} maxZoom={13} />
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {results.map((res, idx) => (
              <Marker key={idx} position={[parseFloat(res.lat), parseFloat(res.long)]}>
                <Popup>
                  <div className="text-sm dark:text-slate-800">
                    <p className="font-semibold mb-1">Ponto {idx + 1}</p>
                    <p>
                      <strong>Lat:</strong> {formatCoordinate(res.lat, true).decimal}°
                    </p>
                    <p>
                      <strong>Lon:</strong> {formatCoordinate(res.long, false).decimal}°
                    </p>
                    <p className="text-xs text-slate-500">
                      <strong>Lat (GMS):</strong> {formatCoordinate(res.lat, true).dms}
                    </p>
                    <p className="text-xs text-slate-500">
                      <strong>Lon (GMS):</strong> {formatCoordinate(res.long, false).dms}
                    </p>
                    {res.h !== undefined && (
                      <p>
                        <strong>Alt. Geométrica (h):</strong> {res.h.toFixed(3)}m
                      </p>
                    )}
                    <p>
                      <strong>Ondulação (N):</strong>{' '}
                      <span className="text-ibge-blue font-medium">
                        {res.fator_conversao}
                        {typeof res.fator_conversao === 'number' ? 'm' : ''}
                      </span>
                    </p>
                    {res.H !== undefined && (
                      <p>
                        <strong>{ALTITUDE_NORMAL_LABEL}:</strong>{' '}
                        <span className="text-ibge-green font-medium">{res.H.toFixed(3)}m</span>
                      </p>
                    )}
                    {res.address && (
                      <p>
                        <strong>Localização:</strong> {res.address}
                      </p>
                    )}
                    <p>
                      <strong>Incerteza:</strong>{' '}
                      {formatUncertainty(res.incerteza) ?? (
                        <>
                          {res.incerteza}
                          {typeof res.incerteza === 'number' ? 'm' : ''}
                        </>
                      )}
                    </p>
                  </div>
                </Popup>
              </Marker>
            ))}
          </MapContainer>
        </div>
      )}

      {addressModal && (
        <div
          className="fixed inset-0 z-[1200] bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => setAddressModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${addressModal.title} - endereço completo`}
            className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xl p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {addressModal.title} - Endereço completo
              </p>
              <button
                type="button"
                onClick={() => setAddressModal(null)}
                aria-label="Fechar"
                className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200 break-words">{addressModal.full}</p>
          </div>
        </div>
      )}
    </div>
  );
}
