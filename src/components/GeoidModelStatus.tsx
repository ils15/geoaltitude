/**
 * Desfecho do resolvedor exibido sob a lista de modelos (S10).
 *
 * `role="status"` anuncia a decisão e as ações explícitas. Um número só é
 * prometido quando o desfecho é `in-coverage`/`global-fallback`; download
 * pendente nunca inicia sozinho e alternativa regional nunca é aplicada sem
 * clique.
 */
import type { Selection } from '../lib/geoidSelection';
import {
  GEOID_EXPERIMENTAL_LABEL,
  geoidDownloadActionLabel,
  geoidModelOption,
  geoidUseActionLabel,
} from '../lib/geoidModelOptions';

function ActionButton({
  children,
  onClick,
  disabled = false,
  testId,
  title,
}: {
  children: string;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      title={title}
      className="rounded-lg border border-ibge-blue/40 bg-white px-2.5 py-1 text-xs font-semibold text-ibge-blue transition-colors hover:bg-ibge-blue/5 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-500 dark:border-ibge-blue/50 dark:bg-slate-800 dark:text-ibge-light-blue dark:disabled:border-slate-600 dark:disabled:text-slate-400"
    >
      {children}
    </button>
  );
}

export function GeoidModelStatus({
  selection,
  onChange,
  globalReady,
  preferredId,
}: {
  selection: Selection | null;
  onChange: (id: string) => void;
  globalReady: boolean;
  /** Modelo escolhido pelo usuário; distingue desfecho de ação explícita. */
  preferredId: string;
}) {
  const testProps = { 'data-testid': 'geoid-selection-status' } as const;

  if (!selection) {
    return (
      <p
        {...testProps}
        data-reason="no-model"
        role="status"
        className="mt-3 text-xs text-slate-600 dark:text-slate-300"
      >
        Informe latitude e longitude válidas para avaliar a cobertura.
      </p>
    );
  }

  if (selection.reason === 'in-coverage' || selection.reason === 'global-fallback') {
    const option = geoidModelOption(selection.modelId);

    // Desfecho global ≠ modelo escolhido: o número não é calculável até o
    // usuário trocar de modelo explicitamente.
    if (selection.reason === 'global-fallback' && selection.modelId && selection.modelId !== preferredId) {
      return (
        <div
          {...testProps}
          data-reason="global-fallback"
          role="status"
          className="mt-3 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-400/70 dark:bg-amber-400/15 dark:text-amber-100"
        >
          <p>
            O modelo escolhido não cobre este ponto; o global{' '}
            <strong className="font-semibold">{option?.name ?? selection.modelId}</strong> cobre e está baixado. Nenhum
            número é exibido sem a troca explícita.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <ActionButton onClick={() => onChange(selection.modelId as string)} testId="geoid-global-action">
              {option ? geoidUseActionLabel(option) : 'Usar modelo global'}
            </ActionButton>
          </div>
        </div>
      );
    }

    return (
      <p
        {...testProps}
        data-reason={selection.reason}
        role="status"
        className="mt-3 rounded-lg border border-emerald-700/30 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-500/50 dark:bg-emerald-500/10 dark:text-emerald-100"
      >
        <strong className="font-semibold">{option?.name ?? selection.modelId}</strong> está baixado e a pré-avaliação
        indica cobertura neste ponto.{' '}
        {selection.reason === 'global-fallback' ? 'Só o modelo global cobre a coordenada. ' : ''}
        {option?.state === 'experimental' ? `${GEOID_EXPERIMENTAL_LABEL}. ` : ''}
        Pode calcular {option?.heightLabel ?? 'a altura'} — sem troca automática de modelo.
        {selection.modelId === 'ibge-hgeohnor2025'
          ? ' A máscara oficial do IBGE decide no cálculo; o bbox só sugere.'
          : ''}
      </p>
    );
  }

  if (selection.reason === 'suggest-other-model') {
    const alternatives = selection.alternatives ?? [];
    return (
      <div
        {...testProps}
        data-reason="suggest-other-model"
        role="status"
        className="mt-3 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-400/70 dark:bg-amber-400/15 dark:text-amber-100"
      >
        <p className="font-semibold">O modelo escolhido não cobre este ponto. Nenhum número é exibido.</p>
        <p className="mt-1">Escolha explicitamente outro modelo — o app não troca sozinho:</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {alternatives.map((alternative) => {
            const option = geoidModelOption(alternative.modelId);
            if (!option) return null;
            return option.downloaded ? (
              <ActionButton key={option.id} onClick={() => onChange(option.id)} testId="geoid-alternative-action">
                {geoidUseActionLabel(option)}
              </ActionButton>
            ) : (
              <ActionButton
                key={option.id}
                disabled
                testId="geoid-download-action"
                title="O download de candidatos ainda não está disponível nesta versão."
              >
                {geoidDownloadActionLabel(option)}
              </ActionButton>
            );
          })}
          {globalReady && (
            <ActionButton onClick={() => onChange('egm2008')} testId="geoid-global-action">
              Usar EGM2008 (global)
            </ActionButton>
          )}
        </div>
      </div>
    );
  }

  if (selection.reason === 'suggest-download') {
    const option = geoidModelOption(selection.modelId);
    if (!option) return null;
    return (
      <div
        {...testProps}
        data-reason="suggest-download"
        role="status"
        className="mt-3 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-400/70 dark:bg-amber-400/15 dark:text-amber-100"
      >
        <p>
          <strong className="font-semibold">{option.name}</strong> cobre este ponto, mas o artefato não foi baixado (
          {option.sizeLabel}). O download não começa sozinho.
        </p>
        {option.state === 'experimental' && (
          <p className="mt-1 font-semibold" data-testid="geoid-experimental-badge">
            {GEOID_EXPERIMENTAL_LABEL}
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <ActionButton
            disabled
            testId="geoid-download-action"
            title="O download de candidatos ainda não está disponível nesta versão."
          >
            {geoidDownloadActionLabel(option)}
          </ActionButton>
          {globalReady && (
            <ActionButton onClick={() => onChange('egm2008')} testId="geoid-global-action">
              Usar EGM2008 (global)
            </ActionButton>
          )}
        </div>
      </div>
    );
  }

  return (
    <p
      {...testProps}
      data-reason={selection.reason}
      role="status"
      className="mt-3 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-600 dark:bg-slate-800/50 dark:text-slate-200"
    >
      {selection.reason === 'out-of-coverage'
        ? 'Nenhum modelo elegível cobre este ponto. Sem número e sem estimativa.'
        : 'Não há modelo elegível para esta coordenada.'}
    </p>
  );
}
