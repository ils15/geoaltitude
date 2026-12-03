import { Cloud, HardDrive } from 'lucide-react';
import type { GeoidFonte } from '../lib/api';

const BADGE_META = {
  api: {
    label: 'API',
    title: 'Ondulação consultada na API pública do IBGE (hgeoHNOR).',
    accessibleLabel: 'Origem da ondulação: API do IBGE',
    Icon: Cloud,
    tone: 'border-ibge-blue/40 bg-ibge-blue/10 text-ibge-blue dark:border-ibge-blue/50 dark:text-ibge-light-blue',
  },
  'grade-local': {
    label: 'Grade local',
    title: 'Ondulação avaliada no navegador com a grade hgeoHNOR2025 (GEO1), sem rede.',
    accessibleLabel: 'Origem da ondulação: grade local hgeoHNOR2025',
    Icon: HardDrive,
    tone: 'border-emerald-700/40 bg-emerald-50 text-emerald-900 dark:border-ibge-green/50 dark:bg-ibge-green/10 dark:text-emerald-200',
  },
} as const;

/**
 * Chip de origem da ondulação. O texto ("API" / "Grade local") é o sinal
 * principal — cor e ícone são reforço, nunca o único indicador.
 */
export function GeoidOriginBadge({
  fonte,
  gradeVersao,
  className = '',
}: {
  fonte?: GeoidFonte | null;
  gradeVersao?: string | null;
  className?: string;
}) {
  if (!fonte) return null;
  const meta = BADGE_META[fonte];
  const Icon = meta.Icon;
  const title = gradeVersao ? `${meta.title} Grade ${gradeVersao}.` : meta.title;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide align-middle ${meta.tone} ${className}`}
      title={title}
      aria-label={meta.accessibleLabel}
      data-testid="geoid-origin-badge"
      data-fonte={fonte}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}
