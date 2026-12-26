import { useState, useRef, useEffect } from 'react'
import { type Point, type Order, type Session, personal, read, save, api } from './model'
import { riderStart } from '../src/catalog'

type Journey = { id: string; start: Point; end: Point; at: number }
function devicePosition() {
  return new Promise<Point>((resolve, reject) => {
    if (!navigator.geolocation)
      return reject(new Error('Device location is unavailable. Use a test pin or a secure connection.'))
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      () => reject(new Error('No GPS fix. Check your location permission or use the test pin.')),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 3000 }
    )
  })
}
export function useDriver(session: Session, notify: (s: string) => void, refresh: () => void) {
  const rider = session.guest?.rider ?? (session.portal?.role === 'Rider' ? session.portal : undefined)
  const [online, setOnline] = useState(false)
  const [device, setDevice] = useState(false)
  const [position, setPosition] = useState<Point>(() => {
    const saved = read<Point>(personal(session, 'pin'), riderStart)
    return Number.isFinite(saved.lat) &&
      Number.isFinite(saved.lng) &&
      Math.abs(saved.lat) <= 90 &&
      Math.abs(saved.lng) <= 180
      ? saved
      : riderStart
  })
  const [ride, setRide] = useState<Journey | null>(null)
  const [warning, setWarning] = useState('')
  const pin = useRef(position)
  const running = useRef(false)
  const writes = useRef(Promise.resolve())
  // Queue manual actions behind in-flight pings so a late write cannot undo going offline.
  function enqueue(fn: () => Promise<void>) {
    const operation = writes.current.then(fn)
    writes.current = operation.catch(() => {})
    return operation
  }
  async function ping(point: Point) {
    if (!rider) return
    const p = { lat: point.lat, lng: point.lng }
    await api('riders/' + rider.id + '/location', rider, p)
    if (!device) {
      pin.current = p
      save(personal(session, 'pin'), p)
    }
    setPosition(p)
    setWarning('')
  }
  async function toggle() {
    if (!rider) return
    if (online) {
      running.current = false
      try {
        await enqueue(async () => {
          await api('store/offline', rider, {})
        })
      } catch (err) {
        running.current = true
        throw err
      }
      setOnline(false)
      setRide(null)
      setWarning('')
    } else {
      await enqueue(async () => ping(device ? await devicePosition() : pin.current))
      running.current = true
      setOnline(true)
    }
    refresh()
  }
  useEffect(() => {
    if (!online) return
    let pending = false,
      active = true
    const timer = window.setInterval(async () => {
      if (pending || !running.current) return
      pending = true
      try {
        await enqueue(async () => {
          if (!active || !running.current) return
          if (device) {
            const p = await devicePosition()
            if (active && running.current) await ping(p)
          } else if (!ride) await ping(pin.current)
          else {
            const f = Math.min(1, (Date.now() - ride.at) / 30000)
            await ping({
              lat: ride.start.lat + f * (ride.end.lat - ride.start.lat),
              lng: ride.start.lng + f * (ride.end.lng - ride.start.lng)
            })
            if (f === 1 && active) {
              setRide(null)
              notify('Demo rider reached the stop. Confirm in Rider.')
            }
          }
        })
      } catch (err) {
        if (active) setWarning((err as Error).message + ' Retrying location updates.')
      } finally {
        pending = false
      }
    }, 5000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [online, ride, device])
  return {
    online,
    device,
    warning,
    toggle,
    position,
    ride,
    selectDevice: (enabled: boolean) => {
      if (!online) {
        setDevice(enabled)
        setPosition(pin.current)
      }
    },
    move: async (p: Point) => {
      if (!running.current || device) return
      setRide(null)
      await enqueue(() => ping(p))
    },
    start: (o: Order) => {
      if (!device && online)
        setRide(ride ? null : { id: o.id, start: position, end: o.dropoff, at: Date.now() })
    }
  }
}
export type Driver = ReturnType<typeof useDriver>
