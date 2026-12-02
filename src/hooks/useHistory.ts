import { useState, useEffect } from 'react';
import { HgeoResult, isHgeoResultItem } from '../lib/api';
import { parseHgeoModel } from '../lib/hgeoModel';

const STORAGE_KEY = 'geoalt_history';
const MAX_ITEMS = 10;

/**
 * Completa a proveniência de um item salvo antes da migração para v2.
 * Item fora do contrato mínimo (sem lat/long/fator_conversao) é descartado —
 * storage adulterado não derruba a UI. Nada mais é descartado: apenas
 * `modelo_versao`/`datum_vertical` ausentes são derivados de `modelo`, e
 * `consultado_em` não é inventado quando desconhecido.
 */
export function normalizeStoredHistoryItem(item: unknown): HgeoResult | null {
  if (!isHgeoResultItem(item)) return null;
  const meta = parseHgeoModel(item.modelo);
  return {
    ...item,
    modelo_versao: item.modelo_versao ?? meta.versao ?? undefined,
    datum_vertical: item.datum_vertical ?? meta.datumVertical ?? undefined,
  };
}

function readStoredHistory(): HgeoResult[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeStoredHistoryItem)
      .filter((item): item is HgeoResult => item !== null);
  } catch {
    return [];
  }
}

export function useHistory() {
  const [history, setHistory] = useState<HgeoResult[]>(readStoredHistory);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(history));
    } catch {
      // storage cheio/indisponível: histórico só fica em memória
    }
  }, [history]);

  const addPoint = (point: HgeoResult) => {
    setHistory((prev) => {
      const exists = prev.some((p) => p.lat === point.lat && p.long === point.long);
      const next = exists ? prev : [point, ...prev].slice(0, MAX_ITEMS);
      return next;
    });
  };

  const clearHistory = () => setHistory([]);

  return { history, addPoint, clearHistory };
}
