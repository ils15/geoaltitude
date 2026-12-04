import React, { useState, useRef } from 'react';
import { ClipboardPaste, Sparkles, UploadCloud, FileText, Loader2, Download, X, FileWarning } from 'lucide-react';
import Papa from 'papaparse';
import { getPontosBatch, abortableSleep, HgeoResult } from '../lib/api';
import { getUndulationsLocal } from '../lib/localBatch';
import { isGeoidTransportFailure } from '../lib/geoidModels';
import { useGeoidSource } from '../hooks/useGeoidSource';
import { GeoidSourceSelector } from './GeoidSourceSelector';
import { GeoidModelPicker } from './GeoidModelPicker';
import { BATCH_REASON, DEFAULT_GEOID_MODEL_ID } from '../lib/geoidModelOptions';
import { isValidCoordinate } from '../lib/validation';
import { applyBatchResponse } from '../lib/batchResults';
import { reverseGeocode } from '../lib/geocoding';
import { fetchTerrainElevationBatch } from '../lib/openServices';
import { downloadText } from '../lib/export';
import { DEMO_ROWS } from '../lib/demoData';
import { parsePastedCoordinates, pasteRowsToDataRows } from '../lib/pasteParser';
import { errorMessage } from '../lib/errors';
import { parseGeoJson, parseKml, parseXlsx } from '../lib/geoImport';

export function BatchUpload({ onBatchResult }: { onBatchResult: (results: HgeoResult[]) => void }) {
  const { source: geoidSource, setSource: setGeoidSource } = useGeoidSource();
  const [geoidModelId, setGeoidModelId] = useState(DEFAULT_GEOID_MODEL_ID);
  // O lote só calcula com o hgeoHNOR (IBGE). O estado participa do bloqueio,
  // em vez de ser write-only: modelo de consulta pontual desabilita o processar.
  const batchModelSupported = geoidModelId === DEFAULT_GEOID_MODEL_ID;
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState({ lat: '', lon: '', h: '' });
  const [parsedData, setParsedData] = useState<Record<string, string>[]>([]);
  const [stats, setStats] = useState({ valid: 0, ignored: 0, failed: 0, foraGrade: 0 });
  const [sourceSummary, setSourceSummary] = useState<{
    total: number;
    local: number;
    fallback: number;
  } | null>(null);
  const [seekAddresses, setSeekAddresses] = useState(false);
  const [seekDem, setSeekDem] = useState(false);
  const [failures, setFailures] = useState<Array<{ lat: string; lon: string; motivo: string }>>([]);
  const abortRef = useRef<AbortController | null>(null);
  const [step, setStep] = useState<'upload' | 'mapping' | 'processing'>('upload');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (selected) {
      setFile(selected);
      setError(null);
      setHeaders([]);
      setParsedData([]);
      setMapping({ lat: '', lon: '', h: '' });
      setStep('upload');
    }
  };

  const parseFile = async () => {
    if (!file) return;
    setLoading(true);
    setError(null);

    const name = file.name.toLowerCase();
    try {
      // XLSX / GeoJSON / KML entram pelo mesmo fluxo de mapeamento do CSV
      if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
        const result = await parseXlsx(file);
        applyImportedRows(
          result,
          ['lat', 'latitude', 'y'],
          ['lon', 'long', 'longitude', 'lng', 'x'],
          ['h', 'alt', 'altitude', 'elev', 'elevacao', 'z', 'altitude_elipsoidal']
        );
        return;
      }
      if (name.endsWith('.geojson') || name.endsWith('.json')) {
        const data: unknown = JSON.parse(await file.text());
        applyImportedRows(parseGeoJson(data, file.name), ['latitude'], ['longitude'], ['altitude_elipsoidal']);
        return;
      }
      if (name.endsWith('.kml') || name.endsWith('.xml')) {
        applyImportedRows(parseKml(await file.text(), file.name), ['latitude'], ['longitude'], ['altitude_elipsoidal']);
        return;
      }
    } catch (err) {
      setError(`Erro ao ler arquivo: ${errorMessage(err)}`);
      setLoading(false);
      return;
    }

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        const data = results.data.map((row) => {
          const typed: Record<string, string> = {};
          for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
            typed[key] =
              typeof value === 'string'
                ? value
                : typeof value === 'number' || typeof value === 'boolean'
                  ? String(value)
                  : '';
          }
          return typed;
        });
        const fields = results.meta.fields || [];

        if (data.length === 0 || fields.length === 0) {
          setError('O arquivo está vazio ou mal formatado.');
          setLoading(false);
          return;
        }

        setHeaders(fields);
        setParsedData(data);

        // Auto-detect columns
        const lowerFields = fields.map((f) => f.toLowerCase().trim());
        const latIdx = lowerFields.findIndex((f) => ['lat', 'latitude', 'y'].includes(f));
        const lonIdx = lowerFields.findIndex((f) => ['lon', 'long', 'longitude', 'lng', 'x'].includes(f));
        const hIdx = lowerFields.findIndex((f) =>
          ['h', 'alt', 'altitude', 'elev', 'elevacao', 'z', 'altitude_elipsoidal'].includes(f)
        );

        setMapping({
          lat: latIdx !== -1 ? fields[latIdx] : '',
          lon: lonIdx !== -1 ? fields[lonIdx] : '',
          h: hIdx !== -1 ? fields[hIdx] : '',
        });

        setStep('mapping');
        setLoading(false);
      },
      error: (err) => {
        setError(`Erro ao ler arquivo: ${err.message}`);
        setLoading(false);
      },
    });
  };

  /** Entra com as linhas de um importador (XLSX/GeoJSON/KML) no fluxo de mapeamento. */
  const applyImportedRows = (
    result: { rows: Record<string, string>[]; warnings: string[]; source: string },
    latAliases: string[],
    lonAliases: string[],
    hAliases: string[]
  ) => {
    if (result.rows.length === 0) {
      setError(`${result.source}: nenhum ponto importado. ${result.warnings.join(' ')}`);
      setLoading(false);
      return;
    }
    const keys = Object.keys(result.rows[0]);
    setHeaders(keys);
    setParsedData(result.rows);
    const lower = keys.map((f) => f.toLowerCase().trim());
    const pick = (aliases: string[]) => {
      const idx = lower.findIndex((f) => aliases.includes(f));
      return idx !== -1 ? keys[idx] : '';
    };
    setMapping({ lat: pick(latAliases), lon: pick(lonAliases), h: pick(hAliases) });
    if (result.warnings.length > 0) setError(result.warnings.join(' '));
    setStep('mapping');
    setLoading(false);
  };

  const processFile = async () => {
    if (!batchModelSupported) {
      setError(BATCH_REASON);
      return;
    }
    if (parsedData.length === 0 || !mapping.lat || !mapping.lon) {
      setError('Selecione ao menos as colunas de Latitude e Longitude.');
      return;
    }

    setStep('processing');
    setLoading(true);
    setProgress(0);
    setStats({ valid: 0, ignored: 0, failed: 0, foraGrade: 0 });
    setSourceSummary(null);

    const abort = new AbortController();
    abortRef.current = abort;
    const collectedFailures: Array<{ lat: string; lon: string; motivo: string }> = [];

    const validPoints: { lat: number; lon: number; h?: number; hEstimada?: boolean }[] = [];
    let ignoredCount = 0;

    for (const row of parsedData) {
      const lat = parseFloat(String(row[mapping.lat] ?? '').replace(',', '.'));
      const lon = parseFloat(String(row[mapping.lon] ?? '').replace(',', '.'));
      let h: number | undefined = undefined;

      if (mapping.h && row[mapping.h]) {
        const parsedH = parseFloat(String(row[mapping.h]).replace(',', '.'));
        if (!isNaN(parsedH)) h = parsedH;
      }

      if (!isNaN(lat) && !isNaN(lon)) {
        if (isValidCoordinate(lat, lon)) {
          validPoints.push({ lat, lon, h });
        } else {
          ignoredCount++;
          collectedFailures.push({ lat: String(lat), lon: String(lon), motivo: 'Fora da área do Brasil (bbox)' });
        }
      } else {
        collectedFailures.push({
          lat: String(row[mapping.lat] ?? ''),
          lon: String(row[mapping.lon] ?? ''),
          motivo: 'Coordenada não numérica',
        });
      }
    }

    setStats({ valid: validPoints.length, ignored: ignoredCount, failed: 0, foraGrade: 0 });
    setFailures(collectedFailures);

    if (validPoints.length === 0) {
      setError(
        `Nenhum ponto dentro do bbox do Brasil. ${ignoredCount > 0 ? `(${ignoredCount} pontos ignorados)` : ''}`
      );
      setLoading(false);
      setStep('mapping');
      return;
    }

    const processedResults: HgeoResult[] = [];
    let completed = 0;
    let failed = 0;
    let foraDaGrade = 0;

    // Modelo geoidal em lote: uma única chamada ao /pontos do IBGE por ~100 pontos
    // (o ponto-a-ponto com intervalo de 1 s inviabilizava arquivos grandes)
    // Sem coluna h: estimar altitudes com o DEM aberto (Copernicus GLO-90),
    // marcadas como estimadas (precisão ≈ ±10 m em relevo acidentado)
    if (seekDem && validPoints.some((p) => p.h === undefined)) {
      const demValues = await fetchTerrainElevationBatch(validPoints.map((p) => ({ lat: p.lat, lon: p.lon })));
      let demOk = 0;
      validPoints.forEach((p, idx) => {
        const v = demValues[idx];
        if (v !== null && p.h === undefined) {
          p.h = v;
          p.hEstimada = true;
          demOk++;
        }
      });
      if (demOk < validPoints.length) {
        collectedFailures.push({
          lat: '-',
          lon: '-',
          motivo: `${validPoints.length - demOk} altitudes não obtidas do DEM (ficarão sem h)`,
        });
      }
    }

    const BATCH_SIZE = 100;
    const PAUSE_MS = 750;
    for (let i = 0; i < validPoints.length; i += BATCH_SIZE) {
      if (abort.signal.aborted) break;
      const chunk = validPoints.slice(i, i + BATCH_SIZE);
      // Carimbo por bloco: um arquivo grande não registra todos os pontos com o
      // horário do início (o lote seguinte pode demorar dezenas de segundos).
      const consultadoEm = new Date().toISOString();
      try {
        // Fonte local: grade HG25 em memória, mesmo contrato de resposta.
        // Fonte auto: API primeiro; falha de transporte/timeout/429/5xx cai para
        // a grade local **por bloco** (mesma política do ponto único) e o resumo
        // final contabiliza os pontos como fallback — nunca silencioso.
        const coords = chunk.map((p) => ({ lat: p.lat, lon: p.lon }));
        let batch: HgeoResult[];
        if (geoidSource === 'local') {
          batch = await getUndulationsLocal(coords);
        } else {
          try {
            batch = await getPontosBatch(coords, { signal: abort.signal });
          } catch (err) {
            // Cancelamento do usuário nunca vira fallback.
            if (abort.signal.aborted) throw err;
            if (geoidSource !== 'auto' || !isGeoidTransportFailure(err)) throw err;
            batch = await getUndulationsLocal(coords, { fallback: true });
          }
        }
        const outcome = applyBatchResponse(chunk, batch, consultadoEm);
        processedResults.push(...outcome.results);
        foraDaGrade += outcome.foraDaGrade;
        collectedFailures.push(...outcome.failures);
      } catch (err) {
        // Cancelamento do usuário não é falha de rede: preserva o que já veio.
        if (abort.signal.aborted) break;
        // Falha do chunk após os retries (rede/HTTP): registra e continua.
        console.error('Erro na consulta em lote ao IBGE:', err);
        failed += chunk.length;
        for (const p of chunk) {
          collectedFailures.push({
            lat: String(p.lat),
            lon: String(p.lon),
            motivo:
              geoidSource === 'local'
                ? 'Grade local hgeoHNOR2025 indisponível ou corrompida'
                : 'Erro de rede/HTTP na consulta ao IBGE',
          });
        }
      }

      completed += chunk.length;
      setProgress(Math.round((completed / validPoints.length) * 100));
      if (i + BATCH_SIZE < validPoints.length) {
        try {
          // Abortável: "Cancelar" interrompe também a pausa entre blocos.
          await abortableSleep(PAUSE_MS, abort.signal);
        } catch {
          break;
        }
      }
    }
    abortRef.current = null;

    // Endereços (Nominatim) são opcionais: ~1 req/s, limitado aos 100 primeiros
    if (seekAddresses) {
      const limit = Math.min(processedResults.length, 100);
      for (let i = 0; i < limit; i++) {
        const res = processedResults[i];
        const addr = await reverseGeocode(parseFloat(res.lat), parseFloat(res.long));
        if (addr) res.address = addr.displayName;
      }
    }

    setStats((s) => ({ ...s, failed, foraGrade: foraDaGrade }));
    setFailures(collectedFailures);

    // Resumo de origem: a grade local só aparece quando foi realmente usada.
    // `geoid_fallback` marca os pontos que caíram para a grade por indisponibilidade
    // da API no modo Automático (a escolha explícita de `local` não conta).
    const localCount = processedResults.filter((r) => r.geoid_fonte === 'grade-local').length;
    const fallbackCount = processedResults.filter((r) => r.geoid_fallback === true).length;
    setSourceSummary({
      total: processedResults.length,
      local: localCount,
      fallback: fallbackCount,
    });
    // Cancelado pelo usuário não é erro: preserva o que já foi processado.
    if (processedResults.length === 0 && !abort.signal.aborted) {
      setError(
        foraDaGrade > 0 && failed === 0
          ? 'Nenhum ponto com cobertura na grade do modelo hgeoHNOR (as coordenadas estão no bbox, mas fora da grade).'
          : 'Nenhum ponto retornou ondulação geoidal (erro de rede/HTTP ou fora da grade do modelo hgeoHNOR).'
      );
    }
    onBatchResult(processedResults);
    setLoading(false);
  };

  const exportFailures = () => {
    if (failures.length === 0) return;
    const csv = ['lat,lon,motivo', ...failures.map((f) => `"${f.lat}","${f.lon}","${f.motivo}"`)].join('\n');
    downloadText(csv, 'geoalt_falhas.csv', 'text/csv;charset=utf-8;');
  };

  const downloadTemplate = () => {
    downloadText('lat,lon\n-23.5505,-46.6333\n-22.9068,-43.1729', 'template_pontos.csv', 'text/csv;charset=utf-8;');
  };

  // Carrega o dataset de demonstração (13 pontos pelo Brasil com h do modelo
  // hgeoHNOR) direto no fluxo, como se o arquivo tivesse sido lido.
  const loadDemo = () => {
    const headers = ['latitude', 'longitude', 'altitude_elipsoidal', 'descricao'];
    setFile(null);
    setError(null);
    setHeaders(headers);
    setParsedData(DEMO_ROWS);
    setMapping({ lat: 'latitude', lon: 'longitude', h: 'altitude_elipsoidal' });
    setStep('mapping');
  };

  // ===== Modo colar: coordenadas de texto livre =====
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const pasteParsed = parsePastedCoordinates(pasteText);

  const loadPasted = () => {
    const rows = pasteRowsToDataRows(pasteParsed.rows);
    if (rows.length === 0) {
      setError('Nenhuma linha colada pôde ser interpretada como coordenada.');
      return;
    }
    setFile(null);
    setError(null);
    setHeaders(['latitude', 'longitude', 'altitude_elipsoidal', 'descricao']);
    setParsedData(rows);
    setMapping({ lat: 'latitude', lon: 'longitude', h: 'altitude_elipsoidal' });
    setPasteOpen(false);
    setPasteText('');
    setStep('mapping');
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 p-6 transition-colors duration-200">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-2">
          <UploadCloud className="w-5 h-5 text-ibge-blue" />
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Processamento em Lote</h2>
        </div>
        <div className="flex items-center gap-3 flex-wrap justify-end">
          {failures.length > 0 && (
            <button
              onClick={exportFailures}
              className="text-sm text-ibge-gold hover:text-ibge-gold/80 font-bold flex items-center gap-1 transition-colors"
              title="Baixar CSV com os pontos não processados e o motivo"
            >
              <FileWarning className="w-4 h-4" />
              Falhas ({failures.length})
            </button>
          )}
          <button
            onClick={() => setPasteOpen(true)}
            className="text-sm text-ibge-blue dark:text-ibge-light-blue hover:text-ibge-blue/80 font-bold flex items-center gap-1 transition-colors"
          >
            <ClipboardPaste className="w-4 h-4" />
            Colar coordenadas
          </button>
          <button
            onClick={loadDemo}
            className="text-sm text-ibge-green hover:text-ibge-green/80 font-bold flex items-center gap-1 transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            Usar dados de exemplo
          </button>
          <button
            onClick={downloadTemplate}
            className="text-sm text-ibge-blue dark:text-ibge-light-blue hover:text-ibge-blue/80 dark:hover:text-ibge-light-blue/80 font-medium flex items-center gap-1 transition-colors"
          >
            <Download className="w-4 h-4" />
            Baixar Template CSV
          </button>
        </div>
      </div>

      <GeoidModelPicker
        value={geoidModelId}
        onChange={setGeoidModelId}
        context="batch"
        className="mb-6 rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-700 dark:bg-slate-800/30"
      />

      <GeoidSourceSelector
        value={geoidSource}
        onChange={setGeoidSource}
        context="batch"
        className="mb-6 rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-700 dark:bg-slate-800/30"
      />

      <div className="space-y-6">
        {step === 'upload' && (
          <div
            className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
              file
                ? 'border-ibge-blue/30 dark:border-ibge-blue/50 bg-ibge-blue/5 dark:bg-ibge-blue/20'
                : 'border-slate-300 dark:border-slate-700 hover:border-ibge-blue/50 dark:hover:border-ibge-blue/50 bg-slate-50 dark:bg-slate-800/50'
            }`}
          >
            <input
              type="file"
              accept=".csv,.txt,.xlsx,.xls,.geojson,.json,.kml,.xml"
              className="hidden"
              ref={fileInputRef}
              onChange={handleFileChange}
            />

            {file ? (
              <div className="flex flex-col items-center gap-3">
                <FileText className="w-10 h-10 text-ibge-blue" />
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">{file.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{(file.size / 1024).toFixed(1)} KB</p>
                </div>
                <div className="flex gap-2 mt-2">
                  <button
                    onClick={() => setFile(null)}
                    className="text-sm text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 font-medium transition-colors"
                  >
                    Remover
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <UploadCloud className="w-10 h-10 text-slate-400 dark:text-slate-500" />
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    Clique para selecionar ou arraste o arquivo
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    CSV/TXT, XLSX, GeoJSON ou KML — ou cole coordenadas de texto livre
                  </p>
                </div>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-4 px-4 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  Procurar Arquivo
                </button>
              </div>
            )}
          </div>
        )}

        {step === 'mapping' && (
          <div className="space-y-4 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
            <h3 className="text-sm font-bold text-ibge-blue dark:text-ibge-light-blue uppercase tracking-wider mb-2">
              Mapeamento de Colunas
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Latitude</label>
                <select
                  value={mapping.lat}
                  onChange={(e) => setMapping({ ...mapping, lat: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-ibge-blue outline-none"
                >
                  <option value="">Selecione...</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Longitude</label>
                <select
                  value={mapping.lon}
                  onChange={(e) => setMapping({ ...mapping, lon: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-ibge-blue outline-none"
                >
                  <option value="">Selecione...</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Altitude (h)
                </label>
                <select
                  value={mapping.h}
                  onChange={(e) => setMapping({ ...mapping, h: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-ibge-blue outline-none"
                >
                  <option value="">Pular / Não usar</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 italic">
              * Identificamos {parsedData.length} linhas prontas para conversão.
            </p>

            <label className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={seekAddresses}
                onChange={(e) => setSeekAddresses(e.target.checked)}
                className="mt-0.5 accent-ibge-blue"
              />
              <span>
                Buscar endereços aproximados (Nominatim/OSM). Opcional e lento (~1 ponto/s, até 100 pontos) — a
                ondulação geoidal N não depende disso.
              </span>
            </label>

            {!mapping.h && (
              <label className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={seekDem}
                  onChange={(e) => setSeekDem(e.target.checked)}
                  className="mt-0.5 accent-ibge-green"
                />
                <span>
                  <strong className="text-ibge-green">Sem coluna de altitude?</strong> Estimar h com o DEM aberto
                  (Copernicus GLO-90 via Open-Meteo, ~100 pontos/chamada). Precisão ≈ ±10 m em relevo acidentado; os
                  pontos ficarão marcados como &quot;h estimada (DEM)&quot;.
                </span>
              </label>
            )}

            <div>
              <p className="text-xs font-bold text-ibge-blue dark:text-ibge-light-blue uppercase tracking-wider mb-2">
                Prévia dos dados ({parsedData.length} linhas)
              </p>
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
                    <tr>
                      {headers.map((h) => (
                        <th key={h} className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {parsedData.slice(0, 5).map((row, i) => (
                      <tr key={i}>
                        {headers.map((h) => (
                          <td
                            key={h}
                            className="px-2 py-1 text-slate-600 dark:text-slate-300 whitespace-nowrap max-w-[200px] truncate"
                          >
                            {String(row[h] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsedData.length > 5 && (
                <p className="text-[11px] text-slate-400 mt-1">
                  … mais {parsedData.length - 5} linhas (prévia dos 5 primeiros)
                </p>
              )}
            </div>
          </div>
        )}

        {step === 'processing' && (
          <div className="p-6 bg-ibge-blue/5 dark:bg-ibge-blue/20 rounded-xl border border-ibge-blue/10 dark:border-ibge-blue/30 transition-colors">
            <div className="flex justify-between text-sm font-medium text-ibge-blue dark:text-ibge-light-blue mb-3">
              <span className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Processando {stats.valid} pontos...
              </span>
              <span>{progress}%</span>
            </div>
            <div className="w-full bg-ibge-blue/10 dark:bg-ibge-blue/20 rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-ibge-blue dark:bg-ibge-light-blue h-2.5 rounded-full transition-all duration-300 ease-out"
                style={{ width: `${progress}%` }}
              />
            </div>
            {stats.ignored > 0 && (
              <p className="text-xs text-ibge-blue dark:text-ibge-light-blue mt-3 font-medium">
                * {stats.ignored} pontos ignorados (fora do bbox do Brasil)
              </p>
            )}
            {stats.foraGrade > 0 && (
              <p className="text-xs text-ibge-blue dark:text-ibge-light-blue mt-3 font-medium">
                * {stats.foraGrade} pontos dentro do bbox, mas fora da grade do modelo (cobertura)
              </p>
            )}
            {stats.failed > 0 && (
              <p className="text-xs text-ibge-gold mt-3 font-medium">
                * {stats.failed} pontos com falha de rede/HTTP (após retries)
              </p>
            )}
            {!loading && sourceSummary && sourceSummary.total > 0 && (
              <div
                data-testid="batch-source-summary"
                aria-live="polite"
                className="mt-3 border-t border-ibge-blue/10 pt-3 dark:border-ibge-blue/30"
              >
                <p className="text-xs font-medium text-ibge-blue dark:text-ibge-light-blue">
                  Resumo: {sourceSummary.total} {sourceSummary.total === 1 ? 'ponto processado' : 'pontos processados'}
                  {sourceSummary.local > 0
                    ? ` · ${sourceSummary.local} ${sourceSummary.local === 1 ? 'ponto' : 'pontos'} na grade local`
                    : ' · ondulações via API do IBGE'}
                  .
                </p>
                {sourceSummary.fallback > 0 && (
                  <p role="status" className="mt-1 flex items-start gap-1.5 text-xs font-medium text-ibge-gold">
                    <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {sourceSummary.fallback === 1
                        ? '1 ponto calculado na grade local por indisponibilidade da API.'
                        : `${sourceSummary.fallback} pontos calculados na grade local por indisponibilidade da API.`}
                    </span>
                  </p>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="mt-3 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
            >
              Cancelar processamento
            </button>
          </div>
        )}
      </div>

      {pasteOpen && (
        <div
          className="fixed inset-0 z-[1200] bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setPasteOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Colar coordenadas"
            className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Colar coordenadas</h3>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                aria-label="Fechar"
                className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
              Uma coordenada por linha: <span className="font-mono">lat, lon[, h]</span> — decimais (ponto ou vírgula)
              ou GMS (<span className="font-mono">22°54&apos;28,9&quot; S</span>). Separe por vírgula, ponto-e-vírgula
              ou tabulação (colar do Excel funciona).
            </p>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={9}
              autoFocus
              placeholder={'-23.5505, -46.6333, 760\n-22°54\'28,9" S; 43°10\'22,4" W\n-15.7939\t-47.8828\t1170'}
              className="w-full px-3 py-2 font-mono text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded-lg focus:ring-2 focus:ring-ibge-blue focus:border-ibge-blue outline-none"
            />
            <div className="mt-3 flex items-center justify-between gap-3 flex-wrap">
              <p className="text-xs text-slate-500 dark:text-slate-400" aria-live="polite">
                {pasteText.trim() ? (
                  <>
                    <span className="font-bold text-ibge-green">{pasteParsed.valid} válida(s)</span>
                    {pasteParsed.invalid > 0 && (
                      <>
                        {' · '}
                        <span className="font-bold text-ibge-gold">{pasteParsed.invalid} não interpretada(s)</span>
                      </>
                    )}
                  </>
                ) : (
                  'Cole ou digite as coordenadas acima.'
                )}
              </p>
              <button
                type="button"
                onClick={loadPasted}
                disabled={pasteParsed.valid === 0}
                className="px-4 py-2 bg-ibge-blue hover:bg-ibge-blue/90 text-white font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Usar {pasteParsed.valid > 0 ? `${pasteParsed.valid} ponto(s)` : 'pontos'}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 p-3 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 border border-red-100 dark:border-red-800/30 rounded-lg text-sm transition-colors">
          {error}
        </div>
      )}

      <div className="mt-6 flex gap-3">
        {step === 'mapping' && (
          <button
            onClick={() => setStep('upload')}
            className="flex-1 px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
          >
            Voltar
          </button>
        )}

        <button
          onClick={() => void (step === 'upload' ? parseFile() : processFile())}
          disabled={
            loading ||
            !batchModelSupported ||
            (step === 'upload' && !file) ||
            (step === 'mapping' && parsedData.length === 0)
          }
          title={batchModelSupported ? undefined : BATCH_REASON}
          className="flex-[2] bg-ibge-blue hover:bg-ibge-blue/90 dark:bg-ibge-blue dark:hover:bg-ibge-blue/80 text-white font-medium py-2.5 rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
        >
          {loading ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : step === 'upload' ? (
            'Ler Arquivo'
          ) : (
            'Processar Agora'
          )}
        </button>
      </div>
    </div>
  );
}
