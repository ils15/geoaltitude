import { useCallback, useState } from 'react';
import { DEFAULT_GEOID_SOURCE, type GeoidSource } from '../lib/geoidModels';

export const GEOID_SOURCE_STORAGE_KEY = 'geoalt.geoidSource';

function isGeoidSource(value: string | null): value is GeoidSource {
  return value === 'auto' || value === 'api' || value === 'local';
}

/**
 * Fonte da ondulação hgeoHNOR: `auto` (API com fallback de transporte), `api`
 * (somente API) ou `local` (somente grade HG25). A escolha fica em
 * localStorage; valor desconhecido ou storage indisponível volta para `auto`.
 */
export function useGeoidSource() {
  const [source, setSourceState] = useState<GeoidSource>(() => {
    try {
      const stored = localStorage.getItem(GEOID_SOURCE_STORAGE_KEY);
      return isGeoidSource(stored) ? stored : DEFAULT_GEOID_SOURCE;
    } catch {
      return DEFAULT_GEOID_SOURCE;
    }
  });

  const setSource = useCallback((next: GeoidSource) => {
    try {
      localStorage.setItem(GEOID_SOURCE_STORAGE_KEY, next);
    } catch {
      // Storage bloqueado (modo privado/cota): a escolha vale para a sessão.
    }
    setSourceState(next);
  }, []);

  return { source, setSource };
}
