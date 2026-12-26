import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { deliveryPins, googleMapsUrl, routeCamera, type MapView, type Stops } from './mapRoute'
import type { Session } from './model'

const GoogleMap = lazy(() => import('./GoogleMap'))
const BackupMap = lazy(() => import('./BackupMap'))
export const MapSettings = createContext<{ maps: Session['maps']; dark: boolean }>({
  maps: null,
  dark: false
})

export function LiveMap({ move, ...stops }: Stops & Pick<MapView, 'move'>) {
  const { maps, dark } = useContext(MapSettings)
  const container = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    resize.observe(container.current!)
    return () => resize.disconnect()
  }, [])

  const pins = deliveryPins(stops)
  const href = googleMapsUrl(pins)
  const view =
    pins.length && size.width && size.height
      ? { pins, move, ...routeCamera(pins, size.width, size.height) }
      : null
  return (
    <div className="delivery-map">
      <div className="map" ref={container} role="region" aria-label="Live delivery map">
        <Suspense
          fallback={
            <div className="map-loading" role="status">
              Loading map…
            </div>
          }
        >
          {!pins.length ? (
            <div className="map-loading">Waiting for a location…</div>
          ) : (
            view &&
            (maps && !failed ? (
              <GoogleMap {...view} {...maps} dark={dark} onFailure={setFailed} />
            ) : (
              <BackupMap {...view} />
            ))
          )}
        </Suspense>
      </div>
      {href && (
        <div className="map-links row wrap">
          {failed && <span role="status">Google Maps unavailable · Backup map</span>}
          <a href={href} target="_blank" rel="noopener noreferrer" className="row">
            Open in Google Maps <ArrowUpRight size={16} />
          </a>
        </div>
      )}
    </div>
  )
}
