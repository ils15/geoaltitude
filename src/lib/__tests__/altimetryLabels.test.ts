import { describe, it, expect } from 'vitest';
import {
  ONDULACAO_LABEL,
  ONDULACAO_SUBTITLE,
  altitudeNormalSubtitle,
  formatConsultedAt,
  formatUncertainty,
  provenanceLine,
} from '../altimetryLabels';

describe('altimetryLabels — semântica de altitude normal', () => {
  it('cartões usam "Ondulação (N)" e ζ do quase-geoide', () => {
    expect(ONDULACAO_LABEL).toBe('Ondulação (N)');
    expect(ONDULACAO_SUBTITLE).toBe('quase-geoide · ζ');
  });

  it('subtítulo de H deriva o DVB da realização, não da UF', () => {
    expect(altitudeNormalSubtitle('hgeoHNOR2025_IMBITUBA')).toBe('REALT-2018 · DVB-I (Imbituba)');
    expect(altitudeNormalSubtitle('hgeoHNOR2025_SANTANA')).toBe('DVB-S (Santana/AP)');
  });

  it('subtítulo neutro quando o modelo não informa o datum', () => {
    expect(altitudeNormalSubtitle(null)).toBe('REALT-2018 · datum vertical não informado');
    expect(altitudeNormalSubtitle('fora_grid')).toBe('REALT-2018 · datum vertical não informado');
    expect(altitudeNormalSubtitle('desconhecido')).toBe('REALT-2018 · datum vertical não informado');
  });

  it('incerteza sempre com 3 decimais', () => {
    expect(formatUncertainty(0.064)).toBe('±0.064 m');
    expect(formatUncertainty('0.0643')).toBe('±0.064 m');
    expect(formatUncertainty('0,07')).toBe('±0.070 m');
    expect(formatUncertainty(null)).toBeNull();
    expect(formatUncertainty('fora_grid')).toBeNull();
  });

  it('sem carimbo válido não inventa a data de hoje', () => {
    expect(formatConsultedAt(undefined)).toBe('data de consulta não registrada');
    expect(formatConsultedAt(null)).toBe('data de consulta não registrada');
    expect(formatConsultedAt('inválida')).toBe('data de consulta não registrada');
    expect(formatConsultedAt('2026-11-30T12:00:00')).toBe('30/11/2026');
  });

  it('linha de proveniência deriva ano e DVB do modelo', () => {
    expect(provenanceLine({ modelo: 'hgeoHNOR2025_IMBITUBA', consultado_em: '2026-12-02T12:00:00' })).toBe(
      'Modelo: hgeoHNOR 2025 · DVB-I · consultado em 02/12/2026'
    );
    expect(provenanceLine({ modelo: 'hgeoHNOR2025_SANTANA', consultado_em: '2026-12-02T12:00:00' })).toBe(
      'Modelo: hgeoHNOR 2025 · DVB-S · consultado em 02/12/2026'
    );
    expect(provenanceLine({ modelo: 'hgeoHNOR2025_SANTANA', consultado_em: '2026-12-01T12:00:00' })).toContain(
      'consultado em 01/12/2026'
    );
  });

  it('legado e fora de grade não inventam versão nem DVB', () => {
    const stamped = { consultado_em: '2026-12-02T12:00:00' };
    expect(provenanceLine({ modelo: 'hgeoHNOR_IMBITUBA', ...stamped })).toBe(
      'Modelo: hgeoHNOR_IMBITUBA · DVB-I · consultado em 02/12/2026'
    );
    expect(provenanceLine({ modelo: 'fora_grid', ...stamped })).toBe(
      'Modelo: fora_grid · consultado em 02/12/2026'
    );
    expect(provenanceLine({ ...stamped })).toBe('Modelo: hgeoHNOR · consultado em 02/12/2026');
  });

  it('proveniência sem carimbo avisa que a data não foi registrada', () => {
    expect(provenanceLine({ modelo: 'hgeoHNOR2025_IMBITUBA' })).toBe(
      'Modelo: hgeoHNOR 2025 · DVB-I · data de consulta não registrada'
    );
  });
});
