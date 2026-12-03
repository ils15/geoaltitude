/**
 * Geometria do polígono da realização Santana (hgeoHNOR2025 / SANT2).
 *
 * O polígono vem do IBGE em coordenadas geográficas (lon, lat) e pode não
 * estar explicitamente fechado (o último vértice não repete o primeiro). A
 * borda é **inclusiva**: um ponto exatamente sobre um segmento — ou sobre um
 * vértice — pertence ao polígono. A tolerância é de 1e-9° (~0,1 mm), suficiente
 * para absorver o arredondamento dos f64 do binário sem transformar pontos
 * próximos da costa em pontos "dentro".
 *
 * Este módulo é puro (sem I/O) e não depende de UI.
 */

/** Vértice geográfico em graus decimais, longitude negativa a oeste. */
export interface HgeohnorPoint {
  readonly lon: number;
  readonly lat: number;
}

/** Vértice também aceito como tupla `[lon, lat]`. */
export type HgeohnorRingPoint = HgeohnorPoint | readonly [number, number];

/** Anel aberto ou fechado; a ordem dos vértices é preservada. */
export type HgeohnorRing = readonly HgeohnorRingPoint[];

/** Tolerância de borda em graus decimais. */
export const POINT_IN_RING_TOLERANCE = 1e-9;

function isTuple(point: HgeohnorRingPoint): point is readonly [number, number] {
  return Array.isArray(point);
}

function pointLon(point: HgeohnorRingPoint): number {
  return isTuple(point) ? point[0] : point.lon;
}

function pointLat(point: HgeohnorRingPoint): number {
  return isTuple(point) ? point[1] : point.lat;
}

/**
 * Distância do ponto ao segmento `a→b`, em graus (mesma unidade das
 * coordenadas). O parâmetro de projeção é preso a [0, 1], então as
 * extremidades também são cobertas.
 */
function distanceToSegment(lon: number, lat: number, a: HgeohnorRingPoint, b: HgeohnorRingPoint): number {
  const ax = pointLon(a);
  const ay = pointLat(a);
  const dx = pointLon(b) - ax;
  const dy = pointLat(b) - ay;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(lon - ax, lat - ay);

  const t = Math.min(1, Math.max(0, ((lon - ax) * dx + (lat - ay) * dy) / lengthSquared));
  const closestLon = ax + t * dx;
  const closestLat = ay + t * dy;
  return Math.hypot(lon - closestLon, lat - closestLat);
}

/**
 * `true` se (lon, lat) está dentro do anel ou sobre a borda.
 *
 * Ray casting com a aresta de borda inclusiva. Anéis com menos de 3 vértices
 * são degenerados e nunca contêm um ponto; isso inclui o caso de 2 pontos.
 */
export function pointInRing(lon: number, lat: number, ring: HgeohnorRing): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (ring.length < 3) return false;

  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const current = ring[i];
    const previous = ring[j];

    if (distanceToSegment(lon, lat, previous, current) <= POINT_IN_RING_TOLERANCE) {
      return true;
    }

    const currentLat = pointLat(current);
    const previousLat = pointLat(previous);
    const crossesLatitude = currentLat > lat !== previousLat > lat;
    if (crossesLatitude) {
      const currentLon = pointLon(current);
      const previousLon = pointLon(previous);
      const intersectionLon =
        previousLon + ((lat - previousLat) * (currentLon - previousLon)) / (currentLat - previousLat);
      if (lon < intersectionLon) inside = !inside;
    }
  }

  return inside;
}
