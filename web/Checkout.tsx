import { useState } from 'react'
import { MapPin, ChevronRight, ShieldCheck, ArrowRight } from 'lucide-react'
import { areas, catalog } from '../src/catalog'
import { type Cart, type Order, api, read, save, price, personal } from './model'
import { bill, cartItems, Drawer, Step, Veg } from './ui'
import type { ShopProps } from './Shop'
export function Checkout(
  p: ShopProps & { cart: Cart; update: (k: number, i: number, n: number) => void }
) {
  const { cart, setCart, session, area, setArea, setDrawer, busy } = p
  function getNote(i: number) {
    const value = read<string>(personal(session, 'note' + i), '')
    return typeof value === 'string' ? value.slice(0, 150) : ''
  }
  const [note, setNote] = useState(() => getNote(area))
  const [problem, setProblem] = useState('')
  const k = catalog[cart.k],
    { full, total } = bill(cart)
  const renew = () => setCart({ ...cart, key: crypto.randomUUID() })
  function pay() {
    p.run(async () => {
      const a = areas[area]
      setProblem('')
      try {
        const order = await api<Order>(
          'orders',
          p.actor,
          {
            restaurant_id: session.restaurants[cart.k].id,
            total,
            dropoff: { lat: a.lat, lng: a.lng },
            delivery_note: note.trim(),
            items: cartItems(cart).map(({ d, unit_price, quantity }) => ({
              name: d.name,
              quantity,
              unit_price
            }))
          },
          cart.key
        )
        // Once creation is confirmed, retries belong to this order, never a new cart.
        setCart(null)
        if (!order.paid && order.status === 'PLACED') {
          try {
            await api('store/orders/' + order.id + '/pay', p.actor, {})
          } catch {
            p.notify('Check the order and retry payment if needed.')
          }
        }
        p.track(order.id)
      } catch (err) {
        setProblem(
          (err as Error).message + ' Check your orders before changing the cart. You can retry safely.'
        )
      }
    })
  }
  return (
    <Drawer
      title="Your cart"
      close={busy ? undefined : () => setDrawer('')}
      footer={
        <>
          {problem && (
            <div role="alert" className="error">
              {problem}
            </div>
          )}
          <div className="row fine muted">
            <ShieldCheck size={17} />
            Mock payment · No real money will be charged
          </div>
          <button className="primary" disabled={busy} onClick={pay}>
            {busy ? 'Placing order…' : 'Place order · ' + price(total)}
            <ArrowRight />
          </button>
        </>
      }
    >
      <fieldset disabled={busy}>
        <button className="row between full" onClick={() => setDrawer('menu' + cart.k)}>
          <h3>{k.name}</h3>
          <span className="link row">
            Add items <ChevronRight size={16} />
          </span>
        </button>
        {cartItems(cart).map(({ d, index, quantity, unit_price }) => (
          <div className="cart-line" key={index}>
            <Veg veg={d.veg} />
            <b>{d.name}</b>
            <Step count={quantity} update={(n) => p.update(cart.k, index, n)} />
            <b>{price(unit_price * quantity)}</b>
          </div>
        ))}
        <div className="block">
          <h3 className="row">
            <MapPin size={18} />
            Delivery address
          </h3>
          <select
            aria-label="Delivery area"
            value={area}
            onChange={(e) => {
              const n = Number(e.target.value)
              setArea(n)
              setNote(getNote(n))
            }}
          >
            {areas.map((a, i) => (
              <option key={a.name} value={i}>
                {a.street}, Bengaluru
              </option>
            ))}
          </select>
          <input
            className="input"
            aria-label="Delivery details"
            maxLength={150}
            placeholder="Flat, building or landmark (optional)"
            value={note}
            onChange={(e) => {
              setNote(e.target.value)
              save(personal(session, 'note' + area), e.target.value)
              renew()
            }}
          />
          <p className="fine muted">
            Estimated delivery in {k.time}–{k.time + 5} minutes
          </p>
        </div>
        <div className="bill block">
          <h3>Bill details</h3>
          <p>
            Item total <span>{price(full)}</span>
          </p>
          <p className="green">
            Restaurant discount ({k.discount}%) <span>−{price(full - total)}</span>
          </p>
          <p>
            Delivery fee <span className="green">Free</span>
          </p>
          <h3>
            To pay<span>{price(total)}</span>
          </h3>
        </div>
      </fieldset>
    </Drawer>
  )
}
