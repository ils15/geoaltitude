import { useEffect, useId, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { GeoidSource } from '../lib/geoidModels';
import { loadHgeohnorGrid } from '../lib/hgeohnor2025Loader';
import { HGEOHNOR2025_GRID_INFO } from '../lib/hgeohnor2025GridInfo';

type GridStatus = 'idle' | 'loading' | 'ready' | 'error';

const SOURCE_OPTIONS: ReadonlyArray<{ id: GeoidSource; label: string; detail: string }> = [
  {
    id: 'auto',
    label: 'Automático',
    detail: 'Usa a API do IBGE e cai para a grade local só sem conexão/timeout/erro do servidor.',
  },
  {
    id: 'api',
    label: 'API',
    detail: 'Sempre a API; falha de rede vira erro.',
  },
  {
    id: 'local',
    label: 'Grade local',
    detail: 'Avalia o modelo no navegador — paridade ≤ 2 cm (medida: 0,5 mm), cobertura na borda pode diferir da API.',
  },
];

const GRID_VERSION = HGEOHNOR2025_GRID_INFO.gradeVersao;
const GRID_SONDAGEM = HGEOHNOR2025_GRID_INFO.sondagemEm.slice(0, 10);

function formatGridSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

const GRID_SIZE = formatGridSize(HGEOHNOR2025_GRID_INFO.bytes);

/**
 * Seletor da fonte da ondulação hgeoHNOR (API x grade HG25).
 *
 * O grupo é um `fieldset`/`legend` com rádios nativos: o texto "API"/"Grade
 * local" já carrega a informação, sem depender de cor. O estado da grade só é
 * sondado quando o usuário escolhe `local` — nada de baixar 1,3 MB em modo API.
 */
export function GeoidSourceSelector({
  value,
  onChange,
  context = 'single',
  showGridStatus = true,
  className = '',
}: {
  value: GeoidSource;
  onChange: (source: GeoidSource) => void;
  context?: 'single' | 'batch';
  showGridStatus?: boolean;
  className?: string;
}) {
  const name = useId();
  const [gridResult, setGridResult] = useState<{ status: 'ready' | 'error'; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (value !== 'local') return;
    let active = true;
    loadHgeohnorGrid()
      .then(() => {
        if (active) setGridResult({ status: 'ready' });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setGridResult({
          status: 'error',
          error: error instanceof Error && error.message ? error.message : String(error),
        });
      });
    return () => {
      active = false;
    };
  }, [value, attempt]);

  const gridStatus: GridStatus =
    value !== 'local' ? 'idle' : gridResult === null ? 'loading' : gridResult.status === 'ready' ? 'ready' : 'error';
  const gridError = gridResult?.error;

  return (
    <div className={className}>
      <fieldset>
        <legend className="text-xs font-bold uppercase tracking-widest text-ibge-blue dark:text-ibge-light-blue">
          Fonte da ondulação (hgeoHNOR)
        </legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {SOURCE_OPTIONS.map((option) => {
            const selected = value === option.id;
            return (
              <label
                key={option.id}
                className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ibge-blue has-[:focus-visible]:ring-offset-1 dark:has-[:focus-visible]:ring-offset-slate-900 ${
                  selected
                    ? 'border-ibge-blue/60 bg-ibge-blue/5 dark:border-ibge-light-blue/50 dark:bg-ibge-blue/20'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/40 dark:hover:border-slate-600'
                }`}
              >
                <input
                  type="radio"
                  name={name}
                  value={option.id}
                  checked={selected}
                  onChange={() => onChange(option.id)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-ibge-blue"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">{option.label}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-slate-600 dark:text-slate-300">
                    {option.detail}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {context === 'batch' && (
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
          No processamento em lote, o modo Automático consulta a API e cai para a grade local por bloco se ela ficar
          indisponível; o resumo final avisa quais pontos vieram do fallback. Escolha Grade local para processar sem
          rede.
        </p>
      )}

      {showGridStatus && (
        <p
          role={gridStatus === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          data-testid="geoid-grid-status"
          data-status={gridStatus}
          className={`mt-2 flex flex-wrap items-center gap-1.5 text-xs ${
            gridStatus === 'error' ? 'text-red-600 dark:text-red-400' : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          {gridStatus === 'loading' && <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />}
          {gridStatus === 'error' && <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />}
          {gridStatus === 'error' ? (
            <>
              <span>
                <strong className="font-semibold">grade local indisponível</strong> — reconecte para baixar
              </span>
              <button
                type="button"
                onClick={() => {
                  setGridResult(null);
                  setAttempt((current) => current + 1);
                }}
                className="font-semibold underline underline-offset-2 hover:text-ibge-blue dark:hover:text-ibge-light-blue"
                title={gridError ?? undefined}
              >
                tentar novamente
              </button>
            </>
          ) : (
            <span>
              {gridStatus === 'ready'
                ? 'grade local disponível'
                : gridStatus === 'loading'
                  ? 'verificando grade local'
                  : 'grade local'}{' '}
              · {GRID_VERSION} · {GRID_SIZE} · sondagem {GRID_SONDAGEM}
              {gridStatus === 'idle' && ' · baixada só ao usar'}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
