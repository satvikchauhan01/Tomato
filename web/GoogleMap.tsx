import { useCallback, useEffect, useState } from 'react'
import { AdvancedMarker, APIProvider, Map, Polyline, useMap } from '@vis.gl/react-google-maps'
import { DeliveryPin, labels } from './DeliveryPin'
import type { MapView } from './mapRoute'

const libraries = ['marker']
let authFailed = false
const dashes = [
  {
    icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.92, strokeWeight: 4, scale: 3 },
    offset: '0',
    repeat: '13px'
  }
]

// Keep manual pan and zoom intact between actual position changes.
function FollowRoute({ center: { lat, lng }, zoom }: Pick<MapView, 'center' | 'zoom'>) {
  const map = useMap()
  useEffect(() => {
    map?.moveCamera({ center: { lat, lng }, zoom })
  }, [map, lat, lng, zoom])
  return null
}

type Props = MapView & {
  apiKey: string
  mapId: string
  dark: boolean
  onFailure: (failed: boolean) => void
}

export default function GoogleMap({ apiKey, mapId, dark, onFailure, pins, center, zoom, move }: Props) {
  const [ready, setReady] = useState(false)
  const fail = useCallback(() => onFailure(true), [onFailure])

  useEffect(() => {
    // Google can report a rejected key after the script has already loaded.
    if (authFailed) return fail()
    window.addEventListener('tomato-maps-auth-failure', fail)
    return () => window.removeEventListener('tomato-maps-auth-failure', fail)
  }, [fail])
  useEffect(() => {
    if (ready) return
    const timer = window.setTimeout(fail, 12000)
    return () => clearTimeout(timer)
  }, [ready, fail])

  return (
    <APIProvider apiKey={apiKey} libraries={libraries} onError={fail}>
      {!ready && (
        <div className="map-loading" role="status">
          Loading Google Maps…
        </div>
      )}
      <Map
        mapId={mapId}
        reuseMaps
        defaultCenter={center}
        defaultZoom={zoom}
        colorScheme={dark ? 'DARK' : 'LIGHT'}
        clickableIcons={false}
        gestureHandling="cooperative"
        streetViewControl={false}
        mapTypeControl={false}
        rotateControl={false}
        zoomControl
        draggableCursor={move ? 'crosshair' : 'grab'}
        onTilesLoaded={() => setReady(true)}
        onClick={({ detail }) => {
          if (detail.latLng) move?.(detail.latLng)
        }}
      >
        <FollowRoute center={center} zoom={zoom} />
        {pins.length > 1 && (
          <Polyline
            path={pins.map((p) => p.point)}
            clickable={false}
            strokeOpacity={0}
            strokeColor="#e72d40"
            icons={dashes}
          />
        )}
        {pins.map(({ point, kind }) => (
          <AdvancedMarker
            key={kind}
            position={point}
            title={labels[kind]}
            anchorLeft="-50%"
            anchorTop="-50%"
            zIndex={kind === 'rider' ? 2 : 1}
          >
            <DeliveryPin kind={kind} />
          </AdvancedMarker>
        ))}
      </Map>
    </APIProvider>
  )
}

// A dashboard and its tracking drawer can both have a map mounted.
Object.assign(window, {
  gm_authFailure: () => {
    authFailed = true
    window.dispatchEvent(new Event('tomato-maps-auth-failure'))
  }
})
