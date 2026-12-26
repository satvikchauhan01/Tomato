import { useRef, useEffect, type ReactNode } from 'react'
import { Star, X, Minus, Plus, Utensils } from 'lucide-react'
import { type Cart, price } from './model'
import { catalog, unitPrice } from '../src/catalog'

export function Photo({ i, food = false }: { i: number; food?: boolean }) {
  const cols = food ? 4 : 3
  const cell = i % 12
  const sheet = i >= 24 ? 'sides' : i >= 12 ? 'meals' : i === 9 ? 'shake' : ''
  return (
    <span
      aria-hidden
      className={food ? 'cutout ' + sheet : 'photo'}
      style={{
        backgroundPosition: `${((cell % cols) / (cols - 1)) * 100}% ${Math.floor(cell / cols) * 50}%`
      }}
    />
  )
}
export function Rating({ value }: { value: number }) {
  return (
    <span className="rating">
      {value.toFixed(1)} <Star size={12} fill="currentColor" />
    </span>
  )
}
export function Veg({ veg }: { veg: boolean }) {
  return (
    <i
      className={'veg ' + (veg ? '' : 'meat')}
      title={veg ? 'Vegetarian' : 'Non-vegetarian'}
      aria-label={veg ? 'Vegetarian' : 'Non-vegetarian'}
    />
  )
}
export function Drawer({
  title,
  close,
  children,
  footer
}: {
  title: string
  close?: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      className="drawer"
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close?.()
      }}
      onClick={(e) => {
        if (e.target === ref.current && e.clientX < ref.current.getBoundingClientRect().left) close?.()
      }}
    >
      <div className="drawer-title row between">
        <h2>{title}</h2>
        {close && (
          <button className="round" aria-label="Close" onClick={close}>
            <X />
          </button>
        )}
      </div>
      <div className="scroll">{children}</div>
      {footer && <div className="drawer-foot">{footer}</div>}
    </dialog>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Utensils size={30} />
      <h3>{title}</h3>
      {children}
    </div>
  )
}
export function Step({ count, update }: { count: number; update: (n: number) => void }) {
  return count ? (
    <div className="step">
      <button aria-label="Remove one" onClick={() => update(count - 1)}>
        <Minus size={16} />
      </button>
      {count}
      <button aria-label="Add one" disabled={count >= 20} onClick={() => update(count + 1)}>
        <Plus size={16} />
      </button>
    </div>
  ) : (
    <button className="add" onClick={() => update(1)}>
      ADD <Plus size={16} />
    </button>
  )
}
export function cartItems(cart: Cart) {
  const k = catalog[cart.k]
  return Object.entries(cart.counts).map(([key, quantity]) => {
    const index = Number(key)
    const d = k.items[index]
    return { d, index, quantity, unit_price: unitPrice(k, d) }
  })
}
export function bill(cart: Cart) {
  return cartItems(cart).reduce(
    (a, row) => ({
      count: a.count + row.quantity,
      total: a.total + row.unit_price * row.quantity,
      full: a.full + row.d.price * 100 * row.quantity
    }),
    { count: 0, total: 0, full: 0 }
  )
}
export function DishPrice({ k, i }: { k: number; i: number }) {
  const item = catalog[k].items[i]
  return (
    <span className="dish-price">
      {price(unitPrice(catalog[k], item))} <s>{price(item.price * 100)}</s>
    </span>
  )
}
