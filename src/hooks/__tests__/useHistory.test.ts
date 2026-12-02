import { describe, it, expect } from 'vitest';
import { normalizeStoredHistoryItem } from '../useHistory';
import type { HgeoResult } from '../../lib/api';

const legado: HgeoResult = {
  lat: '-23.5505',
  long: '-46.6333',
  fator_conversao: '-3.16',
  incerteza: '0.1',
  modelo: 'hgeoHNOR2020_IMBITUBA',
  h: 760,
};

describe('normalizeStoredHistoryItem — histórico salvo antes da migração', () => {
  it('deriva modelo_versao/datum_vertical do campo modelo', () => {
    expect(normalizeStoredHistoryItem(legado)).toMatchObject({
      modelo_versao: '2020',
      datum_vertical: 'DVB-I',
    });
    expect(normalizeStoredHistoryItem({ ...legado, modelo: 'hgeoHNOR2025_SANTANA' })).toMatchObject({
      modelo_versao: '2025',
      datum_vertical: 'DVB-S',
    });
  });

  it('não inventa consultado_em nem descarta os demais campos', () => {
    const normalized = normalizeStoredHistoryItem(legado);
    expect(normalized?.consultado_em).toBeUndefined();
    expect(normalized?.h).toBe(760);
    expect(normalized?.lat).toBe('-23.5505');
  });

  it('meta já gravada tem precedência sobre a derivada', () => {
    const normalized = normalizeStoredHistoryItem({
      ...legado,
      modelo_versao: '2025',
      datum_vertical: 'DVB-S',
      consultado_em: '2026-01-01T00:00:00.000Z',
    });

    expect(normalized).toMatchObject({
      modelo_versao: '2025',
      datum_vertical: 'DVB-S',
      consultado_em: '2026-01-01T00:00:00.000Z',
    });
  });

  it('item fora do contrato mínimo é descartado sem derrubar o histórico', () => {
    expect(normalizeStoredHistoryItem(null)).toBeNull();
    expect(normalizeStoredHistoryItem(1)).toBeNull();
    expect(normalizeStoredHistoryItem('hgeoHNOR2025_IMBITUBA')).toBeNull();
    expect(normalizeStoredHistoryItem({})).toBeNull();
    expect(normalizeStoredHistoryItem({ modelo: 'hgeoHNOR2025_SANTANA' })).toBeNull();
  });
});
