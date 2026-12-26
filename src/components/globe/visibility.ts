// A wrapped longitude may differ by whole turns at the date line.
export function sameLocation(
  surface: { lng: number; lat: number },
  city: { longitude: number; latitude: number },
) {
  const turns = (surface.lng - city.longitude) / 360;
  return Math.abs(surface.lat - city.latitude) <= 0.1 &&
    Math.abs(turns - Math.round(turns)) * 360 <= 0.1;
}
