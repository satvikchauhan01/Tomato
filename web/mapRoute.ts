export type Point = { lat: number; lng: number }
export type Stops = { pickup?: Point; drop?: Point; rider?: Point | null; picked?: boolean }
export type Pin = { kind: 'rider' | 'kitchen' | 'customer'; point: Point }
export type MapView = {
  pins: Pin[]
  center: Point
  zoom: number
  move?: (p: Point) => void
}

export function deliveryPins({ pickup, drop, rider, picked }: Stops) {
  const pins: Pin[] = []
  function add(kind: Pin['kind'], { lat, lng }: Point) {
    pins.push({ kind, point: { lat, lng } })
  }
  if (rider) add('rider', rider)
  if (pickup && !picked) add('kitchen', pickup)
  if (drop) add('customer', drop)
  return pins
}

export function googleMapsUrl(pins: Pin[]) {
  const stops = pins
    .map(({ point: { lat, lng } }) => lat.toFixed(6) + ',' + lng.toFixed(6))
    .filter((value, i, list) => i === 0 || value !== list[i - 1])
  if (!stops.length) return null
  const params = new URLSearchParams({ api: '1' })
  if (stops.length === 1) {
    params.set('query', stops[0]!)
    return 'https://www.google.com/maps/search/?' + params
  }
  params.set('origin', stops[0]!)
  params.set('destination', stops.at(-1)!)
  if (stops.length > 2) params.set('waypoints', stops[1]!)
  params.set('travelmode', 'driving')
  return 'https://www.google.com/maps/dir/?' + params
}

// Use the same Web Mercator viewport on both maps, leaving room for the labels.
export function routeCamera(pins: Pin[], width: number, height: number) {
  const lngs = pins.map(({ point }) => point.lng)
  const ys = pins.map(({ point }) => {
    const lat = Math.max(-85, Math.min(85, point.lat))
    return Math.asinh(Math.tan((lat * Math.PI) / 180))
  })
  const west = Math.min(...lngs),
    east = Math.max(...lngs)
  const south = Math.min(...ys),
    north = Math.max(...ys)
  const scale = Math.min(
    (Math.max(1, width - 120) * 360) / (east - west),
    (Math.max(1, height - 144) * 2 * Math.PI) / (north - south)
  )
  return {
    center: { lat: (Math.atan(Math.sinh((north + south) / 2)) * 180) / Math.PI, lng: (west + east) / 2 },
    zoom: Math.max(1, Math.min(15, Math.floor(Math.log2(scale / 256))))
  }
}
