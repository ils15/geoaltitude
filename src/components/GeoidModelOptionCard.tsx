/**
 * Card de um modelo geoidal no seletor multi-modelo (S10).
 *
 * O estado é sempre textual (Oficial/Experimental/Indisponível); a cor só
 * reforça. Modelo indisponível usa rádio nativo desabilitado e motivo visível,
 * nunca um botão que falha ao ser clicado.
 */
import { GEOID_EXPERIMENTAL_LABEL } from '../lib/geoidModelOptions';
import type { GeoidModelOption, GeoidModelState } from '../lib/geoidModelOptions';

const STATE_LABEL: Readonly<Record<GeoidModelState, string>> = {
  official: 'Oficial (IBGE)',
  experimental: GEOID_EXPERIMENTAL_LABEL,
  unavailable: 'Indisponível',
};

const STATE_TONE: Readonly<Record<GeoidModelState, string>> = {
  official:
    'border-ibge-blue/40 bg-ibge-blue/10 text-ibge-blue dark:border-ibge-blue/50 dark:bg-ibge-blue/20 dark:text-ibge-light-blue',
  experimental:
    'border-amber-400 bg-[#fffbeb] text-[#451a03] dark:border-amber-400/70 dark:bg-[#451a03] dark:text-[#fef3c7]',
  unavailable:
    'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
};

function StateBadge({ state }: { state: GeoidModelState }) {
  return (
    <span
      data-testid="geoid-state-badge"
      data-state={state}
      className={`inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase leading-tight tracking-wide ${STATE_TONE[state]}`}
    >
      {STATE_LABEL[state]}
    </span>
  );
}

export function GeoidModelOptionCard({
  option,
  name,
  checked,
  disabled,
  disabledReason,
  onChange,
}: {
  option: GeoidModelOption;
  name: string;
  checked: boolean;
  disabled: boolean;
  disabledReason?: string;
  onChange: (id: string) => void;
}) {
  const reasonId = `${name}-${option.id}-reason`;
  const describedBy = disabledReason ? reasonId : undefined;

  return (
    <label
      data-model-id={option.id}
      data-group={option.group}
      data-state={option.state}
      title={
        option.state === 'official'
          ? 'Modelo oficial do IBGE; "oficial" é reservado ao Brasil.'
          : option.state === 'experimental'
            ? 'Candidato com fidelidade (G1) medida, sem verificação independente (G2).'
            : option.unavailableReason
      }
      className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ibge-blue has-[:focus-visible]:ring-offset-1 dark:has-[:focus-visible]:ring-offset-slate-900 ${
        disabled
          ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-80 dark:border-slate-700 dark:bg-slate-800/30'
          : checked
            ? 'border-ibge-blue/60 bg-ibge-blue/5 dark:border-ibge-light-blue/50 dark:bg-ibge-blue/20'
            : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/40 dark:hover:border-slate-600'
      }`}
    >
      <input
        type="radio"
        name={name}
        value={option.id}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(option.id)}
        aria-describedby={describedBy}
        className="mt-0.5 h-4 w-4 shrink-0 accent-ibge-blue"
      />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-semibold text-slate-900 dark:text-white">{option.name}</span>
          {option.state && <StateBadge state={option.state} />}
          {option.group === 'global' && (
            <span className="rounded-full border border-slate-300 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-600 dark:text-slate-300">
              global
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-[11px] leading-snug text-slate-600 dark:text-slate-300">
          {option.heightLabel} · {option.resolution} · {option.datum}
        </span>
        <span className="mt-0.5 block text-[11px] leading-snug text-slate-600 dark:text-slate-300">
          Tamanho: {option.sizeLabel} ·{' '}
          <a
            href={option.license.url}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => event.stopPropagation()}
            className="font-medium text-ibge-blue underline underline-offset-2 hover:text-ibge-blue/80 dark:text-ibge-light-blue"
            aria-label={`Licença ${option.license.id} de ${option.name} (abre em nova aba)`}
          >
            Licença {option.license.id}
          </a>
        </span>
        {option.license.attribution && (
          <span
            data-testid="geoid-license-attribution"
            className="mt-0.5 block text-[11px] leading-snug text-slate-500 dark:text-slate-400"
          >
            {option.license.attribution}
          </span>
        )}
        {option.note && !disabledReason && (
          <span className="mt-1 block text-[11px] leading-snug text-slate-500 dark:text-slate-400">{option.note}</span>
        )}
        {disabledReason && (
          <span
            id={reasonId}
            className="mt-1 block text-[11px] font-medium leading-snug text-slate-700 dark:text-slate-200"
          >
            {disabledReason}
          </span>
        )}
      </span>
    </label>
  );
}
