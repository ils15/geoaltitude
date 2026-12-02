export function isValidCoordinate(lat: number, lon: number): boolean {
  // Extensões aproximadas do Brasil (bbox do app) — NÃO é a cobertura do modelo.
  // Latitude: Entre -34 e 6
  // Longitude: Entre -74 e -32
  return lat >= -34 && lat <= 6 && lon >= -74 && lon <= -32;
}

/**
 * Mensagem de cobertura para coordenadas recusadas ou devolvidas como
 * `fora_grid` pela API.
 *
 * Estar dentro do bbox do Brasil **não** significa estar coberto pelo modelo
 * geoidal: Fernando de Noronha, por exemplo, está dentro do bbox e retorna
 * `fora_grid`. O texto evita prometer "cobertura do Brasil".
 */
export function coverageHint(lat: number, lon: number): string {
  if (isValidCoordinate(lat, lon)) {
    return 'Coordenada dentro do bbox do Brasil, mas fora da grade do modelo hgeoHNOR (ex.: ilhas oceânicas). O bbox não garante cobertura.';
  }
  return `Coordenada fora do bbox do Brasil (Lat: -34 a 6, Lon: -74 a -32) em ${lat}, ${lon}. O bbox é apenas um recorte geográfico — não define a cobertura do modelo.`;
}

export function gmsToDec(g: number, m: number, s: number): number {
  const sign = g < 0 ? -1 : 1;
  return sign * (Math.abs(g) + m / 60 + s / 3600);
}
