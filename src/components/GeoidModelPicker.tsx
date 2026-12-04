/**
 * Seletor multi-modelo de geóide (S10).
 *
 * A lista apresenta o catálogo agrupado e o desfecho de `resolveGeoidModel`
 * para a coordenada: cobertura confirmada, download pendente, outro modelo
 * regional ou indisponibilidade. Nenhum modelo é trocado automaticamente e
 * nenhum número é exibido quando o desfecho não autoriza cálculo.
 *
 * Não substitui `GeoidSourceSelector` (API × grade local) nem
 * `GeoidOriginBadge` (origem do ζ): esta é a camada de *modelo*.
 */
import { useId } from 'react';
import {
  BATCH_REASON,
  GEOID_MODEL_GROUPS,
  GEOID_MODEL_OPTIONS,
  geoidModelOption,
  isGeoidSelectionUsable,
  resolveGeoidSelection,
} from '../lib/geoidModelOptions';
import { GeoidModelOptionCard } from './GeoidModelOptionCard';
import { GeoidModelStatus } from './GeoidModelStatus';

export function GeoidModelPicker({
  value,
  onChange,
  lat,
  lon,
  context = 'single',
  className = '',
}: {
  value: string;
  onChange: (id: string) => void;
  lat?: number;
  lon?: number;
  context?: 'single' | 'batch';
  className?: string;
}) {
  const name = useId();
  const selection = context === 'single' ? resolveGeoidSelection(lat, lon, value) : null;
  const hintOption =
    selection?.hint && selection.hint.modelId !== value ? geoidModelOption(selection.hint.modelId) : undefined;

  const globalReady = (() => {
    if (context !== 'single' || !selection) return false;
    if (selection.reason !== 'suggest-other-model' && selection.reason !== 'suggest-download') return false;
    const global = resolveGeoidSelection(lat, lon, 'egm2008');
    return isGeoidSelectionUsable(global) && global?.modelId === 'egm2008';
  })();

  return (
    <fieldset
      data-testid="geoid-model-picker"
      data-context={context}
      className={`min-w-0 ${className}`}
      aria-describedby={`${name}-intro`}
    >
      <legend className="text-xs font-bold uppercase tracking-widest text-ibge-blue dark:text-ibge-light-blue">
        Modelo geoidal
      </legend>
      <p id={`${name}-intro`} className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
        A cobertura decide; a lista não troca de modelo sozinha. “Oficial” é reservado ao IBGE.
      </p>

      <div className="mt-3 space-y-3">
        {GEOID_MODEL_GROUPS.map((group) => (
          <div key={group.id}>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {group.label}
            </p>
            <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">
              {GEOID_MODEL_OPTIONS.filter((option) => option.group === group.id).map((option) => {
                const batchDisabled = context === 'batch' && option.id !== 'ibge-hgeohnor2025';
                const disabled = option.state === 'unavailable' || batchDisabled;
                const reason =
                  option.state === 'unavailable' ? option.unavailableReason : batchDisabled ? BATCH_REASON : undefined;
                return (
                  <GeoidModelOptionCard
                    key={option.id}
                    option={option}
                    name={name}
                    checked={value === option.id}
                    disabled={disabled}
                    disabledReason={reason}
                    onChange={onChange}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {context === 'batch' ? (
        <p
          role="status"
          data-testid="geoid-selection-status"
          data-reason="batch"
          className="mt-3 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-600 dark:bg-slate-800/50 dark:text-slate-200"
        >
          No lote, a cobertura é avaliada ponto a ponto com o <strong className="font-semibold">hgeoHNOR (IBGE)</strong>
          . Ponto fora da grade vira motivo, não número.
        </p>
      ) : (
        <GeoidModelStatus selection={selection} onChange={onChange} globalReady={globalReady} preferredId={value} />
      )}

      {hintOption && (
        <p data-testid="geoid-bbox-hint" className="mt-2 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          A coordenada fica na área de <strong className="font-semibold">{hintOption.name}</strong>; o modelo escolhido
          foi mantido. O bbox é dica, não cobertura.
        </p>
      )}
    </fieldset>
  );
}
