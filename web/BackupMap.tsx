import { Map, Overlay, ZoomControl, type PigeonProps } from 'pigeon-maps'
import { DeliveryPin } from './DeliveryPin'
import type { MapView } from './mapRoute'

function RouteLine({ pins, latLngToPixel }: Pick<MapView, 'pins'> & PigeonProps) {
  if (!latLngToPixel || pins.length < 2) return null
  const points = pins.map(({ point }) => latLngToPixel([point.lat, point.lng]).join(','))
  return (
    <svg width="100%" height="100%" aria-hidden style={{ position: 'absolute', pointerEvents: 'none' }}>
      <polyline
        points={points.join(' ')}
        fill="none"
        stroke="#e72d40"
        strokeWidth={4}
        strokeDasharray="6 7"
        strokeLinecap="round"
      />
    </svg>
  )
}

export default function BackupMap({ pins, center, zoom, move }: MapView) {
  return (
    <Map
      center={[center.lat, center.lng]}
      zoom={zoom}
      maxZoom={19}
      metaWheelZoom
      attributionPrefix={false}
      onClick={({ latLng: [lat, lng] }) => move?.({ lat, lng })}
    >
      <RouteLine pins={pins} />
      {pins.map(({ kind, point }) => (
        <Overlay
          key={kind}
          anchor={[point.lat, point.lng]}
          offset={[16, 16]}
          style={{ zIndex: kind === 'rider' ? 2 : 1, pointerEvents: 'none' }}
        >
          <DeliveryPin kind={kind} />
        </Overlay>
      ))}
      <ZoomControl />
    </Map>
  )
}
