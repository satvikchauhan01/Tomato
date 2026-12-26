import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deliveryPins, googleMapsUrl, routeCamera } from '../web/mapRoute.js'

const rider = { lat: 12.9291, lng: 77.6192, seen_at: 'private' }
const pickup = { lat: 12.9322, lng: 77.6288, name: 'Kitchen' }
const drop = { lat: 12.9344, lng: 77.6169 }

test('Maps directions only include current coordinates and remove the pickup after collection', () => {
  const pins = deliveryPins({ rider, pickup, drop })
  assert.deepEqual(
    pins.map((p) => p.kind),
    ['rider', 'kitchen', 'customer']
  )
  assert.deepEqual(pins[0]?.point, { lat: rider.lat, lng: rider.lng })
  const url = new URL(googleMapsUrl(pins)!)
  assert.equal(url.origin + url.pathname, 'https://www.google.com/maps/dir/')
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    api: '1',
    origin: '12.929100,77.619200',
    destination: '12.934400,77.616900',
    waypoints: '12.932200,77.628800',
    travelmode: 'driving'
  })
  const trip = deliveryPins({ rider, pickup, drop, picked: true })
  assert.deepEqual(
    trip.map((p) => p.kind),
    ['rider', 'customer']
  )
  assert.ok(!new URL(googleMapsUrl(trip)!).searchParams.has('waypoints'))
})

test('Maps links handle no GPS, a single rider and identical stop locations', () => {
  assert.equal(googleMapsUrl([]), null)
  const before = new URL(googleMapsUrl(deliveryPins({ rider: null, pickup, drop }))!)
  assert.equal(before.searchParams.get('origin'), '12.932200,77.628800')
  const solo = googleMapsUrl(deliveryPins({ rider }))
  assert.equal(solo, 'https://www.google.com/maps/search/?api=1&query=12.929100%2C77.619200')
  assert.equal(googleMapsUrl(deliveryPins({ rider, drop: rider, picked: true })), solo)
})

test('Route camera keeps a single pin visible and fits wider routes on narrow screens', () => {
  const one = routeCamera(deliveryPins({ rider }), 340, 260)
  assert.equal(one.zoom, 15)
  assert.ok(Math.abs(one.center.lat - rider.lat) < 1e-8)
  assert.ok(Math.abs(one.center.lng - rider.lng) < 1e-8)
  const pins = deliveryPins({ pickup, drop: { lat: pickup.lat, lng: 77.597 } })
  const mobile = routeCamera(pins, 320, 260)
  const desktop = routeCamera(pins, 1060, 260)
  assert.ok(mobile.zoom < desktop.zoom)
  assert.ok(mobile.center.lng < pickup.lng && mobile.center.lng > 77.597)
  assert.deepEqual(mobile.center, desktop.center)
})
