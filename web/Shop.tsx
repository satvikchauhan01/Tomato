import { useRef, useState, useEffect } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Heart,
  SlidersHorizontal,
  Clock3,
  BadgePercent,
  Check,
  ArrowDownUp,
  ShoppingBag,
  ArrowUpRight
} from 'lucide-react'
import { areas, catalog, categories } from '../src/catalog'
import {
  type Actions,
  type Cart,
  active,
  price,
  read,
  personal,
  save,
  distance,
  stage,
  kitchen,
  short,
  clock
} from './model'
import { Checkout } from './Checkout'
import { Photo, Rating, Veg, Drawer, Empty, Step, bill, DishPrice } from './ui'

// Sprite offsets correspond to the item order of each kitchen.
const dishPhotos = [
  [0, 12, 13, 14],
  [15, 16, 17, 10],
  [2, 18, 19, 9, 11, -1],
  [3, 20, 21, 22],
  [7, 23, 24, 25],
  [4, 26, 8, 27],
  [5, 28, 29, 30],
  [6, 31, 9, 32],
  [8, 33, 34, 35]
]
function Banner({ open }: { open: (k: number) => void }) {
  const [slide, setSlide] = useState(0)
  const slides = [
    {
      title: 'Flat',
      deal: '50% OFF',
      copy: 'On your favourite burgers & combos',
      restaurant: 2,
      category: 2
    },
    {
      title: 'Get',
      deal: '40% OFF',
      copy: 'On hand-stretched pizzas & pasta',
      restaurant: 1,
      category: 1
    },
    {
      title: 'Save',
      deal: '30%',
      copy: 'On chocolate cakes & creamy shakes',
      restaurant: 7,
      category: 6
    }
  ]
  const offer = slides[slide]
  return (
    <div className="offers">
      <div className={'hero slide' + slide}>
        <div className="rays" />
        <div className="hero-copy">
          <div className="eyebrow">
            <BadgePercent size={17} strokeWidth={2.4} />
            DEAL OF THE DAY
          </div>
          <h1>
            {offer.title} <em>{offer.deal}</em>
          </h1>
          <p>{offer.copy}</p>
          <button onClick={() => open(offer.restaurant)}>
            Order now <ArrowRight size={19} />
          </button>
        </div>
        <svg className="swoop" viewBox="0 0 130 68" fill="none" aria-hidden="true">
          <path
            d="M4 41 Q24 14 49 18 C82 23 59 55 48 42 C30 17 95 14 116 48 M93 42 Q111 43 118 52 L118 26"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <div className="hero-art">
          {slide === 0 ? (
            <img src="/store/hero.webp" alt="Crispy chicken burger, fries and iced cola" />
          ) : (
            <Photo i={offer.category} food />
          )}
        </div>
        <svg className="accent" fill="none" viewBox="0 0 70 70" aria-hidden="true">
          <path
            d="M4 38 l25 10 M24 12 l17 21 M52 4 l2 21"
            stroke="white"
            strokeWidth="7"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="pages">
        {slides.map((_, i) => (
          <button
            key={i}
            aria-label={'Show offer ' + (i + 1)}
            aria-pressed={i === slide}
            onClick={() => setSlide(i)}
          >
            <i />
          </button>
        ))}
      </div>
    </div>
  )
}
const options = ['Recommended', 'Fastest delivery', 'Highest rated', 'Nearest first', 'Biggest discount']
const filters = ['Pure veg', 'Rating 4.5+', 'Under 30 mins', '50% off', 'Saved']
export type ShopProps = Actions & {
  area: number
  search: string
  setSearch: (s: string) => void
  cart: Cart | null
  setCart: (c: Cart | null) => void
  drawer: string
  setDrawer: (name: string) => void
  setArea: (i: number) => void
}
export function Shop(p: ShopProps) {
  const { area, search, setSearch, cart, setCart, drawer, setDrawer, board } = p
  const [selected, setSelected] = useState(-1)
  const [filter, setFilter] = useState<string[]>([])
  const [sort, setSort] = useState(options[0])
  const [favourites, setFav] = useState<number[]>(() => {
    const saved = read<number[]>(personal(p.session, 'favourites'), [])
    return Array.isArray(saved) ? saved.filter((i) => Number.isInteger(i) && catalog[i]) : []
  })
  const [veg, setVeg] = useState(false)
  const strip = useRef<HTMLDivElement>(null)
  const [ends, setEnds] = useState([true, false])
  const list = useRef<HTMLElement>(null)
  const open = (i: number) => {
    setVeg(filter.includes('Pure veg'))
    setDrawer('menu' + i)
  }
  const menu = drawer.startsWith('menu') ? Number(drawer.slice(4)) : -1
  const close = () => setDrawer('')
  const clear = () => {
    setSelected(-1)
    setFilter([])
    setSearch('')
    setSort(options[0])
  }
  const hideTop = !!search.trim()
  function flip(f: string) {
    setFilter((prev) => (prev.includes(f) ? prev.filter((v) => v !== f) : [...prev, f]))
  }
  const measure = () => {
    const el = strip.current
    if (el) setEnds([el.scrollLeft < 2, el.scrollLeft + el.clientWidth >= el.scrollWidth - 2])
  }
  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [hideTop])
  useEffect(() => {
    if (hideTop) window.scrollTo(0, 0)
  }, [hideTop])
  const visible = catalog
    .map((k, i) => ({ ...k, i, km: distance(k, areas[area]) }))
    .filter(
      (k) =>
        (selected < 0 || k.items.some((d) => d.category === selected)) &&
        (!filter.includes('Pure veg') || k.items.every((d) => d.veg)) &&
        (!filter.includes('Rating 4.5+') || k.rating >= 4.5) &&
        (!filter.includes('Under 30 mins') || k.time < 30) &&
        (!filter.includes('50% off') || k.discount === 50) &&
        (!filter.includes('Saved') || favourites.includes(k.i)) &&
        [k.name, k.area, k.cuisines, ...k.items.map((d) => d.name)].some((s) =>
          s.toLowerCase().includes(search.toLowerCase().trim())
        )
    )
    .sort(
      (a, b) =>
        [0, a.time - b.time, b.rating - a.rating, a.km - b.km, b.discount - a.discount][
          options.indexOf(sort)
        ]
    )
  function favorite(i: number) {
    const next = favourites.includes(i) ? favourites.filter((a) => a !== i) : [...favourites, i]
    setFav(next)
    save(personal(p.session, 'favourites'), next)
  }
  function update(k: number, i: number, num: number) {
    if (
      cart &&
      cart.k !== k &&
      !window.confirm(
        'Your bag contains food from ' +
          catalog[cart.k].name +
          '. Start a new bag with ' +
          catalog[k].name +
          '?'
      )
    )
      return
    const counts = { ...(cart?.k === k ? cart.counts : {}), [i]: num }
    if (!num) delete counts[i]
    setCart(Object.keys(counts).length ? { k, counts, key: crypto.randomUUID() } : null)
  }
  const pending = board.orders.filter(active)
  const shop = catalog[menu]
  return (
    <>
      {pending.length > 0 && (
        <button
          className="ongoing row"
          onClick={() => (pending.length > 1 ? setDrawer('orders') : p.track(pending[0].id))}
        >
          <span className="pulse" />
          <b>{pending.length > 1 ? pending.length + ' active orders' : stage(pending[0])}</b>
          {pending.length === 1 && <span>{kitchen(p.session, pending[0].restaurant_id).name}</span>}
          <strong>
            {pending.length > 1 ? 'View orders' : 'Track order'} <ArrowRight size={17} />
          </strong>
        </button>
      )}
      {!hideTop && (
        <>
          <Banner open={open} />
          <section className="mind">
            <div className="row between">
              <h2>What’s on your mind?</h2>
              <div className="row tight">
                {[-1, 1].map((dir, i) => (
                  <button
                    key={dir}
                    className="round"
                    aria-label={i ? 'Next cuisines' : 'Previous cuisines'}
                    disabled={ends[i]}
                    onClick={() =>
                      strip.current?.scrollBy({
                        left: dir * strip.current.clientWidth * 0.75,
                        behavior: 'smooth'
                      })
                    }
                  >
                    {i ? <ArrowRight /> : <ArrowLeft />}
                  </button>
                ))}
              </div>
            </div>
            <div className="cuisines" ref={strip} onScroll={measure}>
              {categories.map((name, i) => (
                <button
                  key={name}
                  aria-pressed={i === selected}
                  onClick={() => {
                    setSelected(selected === i ? -1 : i)
                    if (window.innerWidth < 750) list.current?.scrollIntoView({ behavior: 'smooth' })
                  }}
                >
                  <Photo i={i} food />
                  <span>{name}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      )}
      <section ref={list} className="restaurant-section">
        <div className="heading row between">
          <h2>
            {hideTop
              ? 'Search results'
              : selected >= 0
                ? categories[selected] + ' near you'
                : 'Restaurants near you'}
          </h2>
          <div className="filters row tight">
            <button
              className={'chip ' + (filter.length ? 'on' : '')}
              onClick={() => setDrawer('filters')}
            >
              <SlidersHorizontal />
              Filters{filter.length ? ' (' + filter.length + ')' : ''}
            </button>
            <button
              className={'chip ' + (sort !== options[0] ? 'on' : '')}
              onClick={() => setDrawer('sort')}
            >
              {sort === options[0] ? 'Sort by' : sort}
              <ChevronDown />
            </button>
            {filters.slice(0, 3).map((f) => (
              <button className="chip" aria-pressed={filter.includes(f)} key={f} onClick={() => flip(f)}>
                {f === 'Pure veg' && <Veg veg />}
                {f}
              </button>
            ))}
          </div>
        </div>
        {(selected >= 0 || filter.length > 0 || hideTop || sort !== options[0]) && (
          <div className="summary row">
            {visible.length} {visible.length === 1 ? 'restaurant' : 'restaurants'}{' '}
            {hideTop ? 'for “' + search + '”' : ''} {filter.join(' · ')}
            <button className="link" onClick={clear}>
              Clear all
            </button>
          </div>
        )}
        {!visible.length ? (
          <Empty title="No restaurants found">
            <button className="link" onClick={clear}>
              Clear search and filters
            </button>
          </Empty>
        ) : (
          <div className="restaurants">
            {visible.map((k) => (
              <article className="restaurant" key={k.key}>
                <button className="listing" onClick={() => open(k.i)}>
                  <div className="cover">
                    <Photo i={k.i} />
                    <div className="discount">{k.discount}% OFF</div>
                  </div>
                  <div className="row between">
                    <h3>{k.name}</h3>
                    <Rating value={k.rating} />
                  </div>
                  <div className="row meta">
                    <Clock3 size={15} /> {k.time}–{k.time + 5} mins <span>•</span> {k.km.toFixed(1)} km
                  </div>
                  <p className="muted">{k.cuisines}</p>
                </button>
                <button
                  className="heart round"
                  aria-label={'Save ' + k.name}
                  aria-pressed={favourites.includes(k.i)}
                  onClick={() => favorite(k.i)}
                >
                  <Heart fill={favourites.includes(k.i) ? 'currentColor' : 'none'} />
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
      {['sort', 'filters'].includes(drawer) && (
        <Drawer
          title={drawer === 'sort' ? 'Sort by' : 'Filters'}
          close={close}
          footer={
            <button className="primary" onClick={close}>
              Show {visible.length} restaurants <ArrowRight />
            </button>
          }
        >
          {(drawer === 'sort' ? options : filters).map((name) => (
            <button
              className="option"
              key={name}
              onClick={() => {
                if (drawer === 'sort') {
                  setSort(name)
                  close()
                } else flip(name)
              }}
            >
              {name === 'Saved' ? (
                <Heart />
              ) : drawer === 'sort' ? (
                <ArrowDownUp />
              ) : (
                <SlidersHorizontal />
              )}
              {name}
              {(name === sort || filter.includes(name)) && <Check className="red" />}
            </button>
          ))}
          <button
            className="link spaced"
            onClick={() => {
              clear()
              close()
            }}
          >
            Reset all
          </button>
        </Drawer>
      )}
      {shop && (
        <Drawer
          title={shop.name}
          close={close}
          footer={
            cart?.k === menu ? (
              <button className="primary between" onClick={() => setDrawer('cart')}>
                <span>
                  {bill(cart).count} in cart · {price(bill(cart).total)}
                </span>
                <span>
                  View cart <ArrowRight />
                </span>
              </button>
            ) : undefined
          }
        >
          <div className="menu-photo">
            <Photo i={menu} />
            <div className="discount">{shop.discount}% OFF</div>
          </div>
          <div className="row between spaced">
            <strong>{shop.cuisines}</strong>
            <Rating value={shop.rating} />
          </div>
          <div className="muted row fine">
            <Clock3 size={16} />
            {shop.time}–{shop.time + 5} min · {shop.area}
          </div>
          <div className="row between spaced">
            <h3>Menu</h3>
            <button className="chip" aria-pressed={veg} onClick={() => setVeg(!veg)}>
              <Veg veg />
              Veg only
            </button>
          </div>
          {shop.items.map((d, i) =>
            !veg || d.veg ? (
              <div className="dish" key={i}>
                <div>
                  <Veg veg={d.veg} />
                  <h3>{d.name}</h3>
                  <DishPrice k={menu} i={i} />
                  <p className="muted fine">{d.description}</p>
                </div>
                <div className="dish-ctrl">
                  {dishPhotos[menu][i] === -1 ? (
                    <span className="combo" />
                  ) : (
                    <Photo food i={dishPhotos[menu][i]} />
                  )}{' '}
                  <Step
                    count={cart?.k === menu ? cart.counts[i] || 0 : 0}
                    update={(n) => update(menu, i, n)}
                  />
                </div>
              </div>
            ) : null
          )}
        </Drawer>
      )}
      {drawer === 'cart' &&
        (p.busy && !cart ? (
          <Drawer title="Confirming payment">
            <p role="status">Order placed. Checking payment…</p>
          </Drawer>
        ) : cart ? (
          <Checkout {...p} cart={cart} update={update} />
        ) : (
          <Drawer title="Your cart" close={close}>
            <Empty title="Your cart is empty">
              <button className="link" onClick={close}>
                Browse restaurants
              </button>
            </Empty>
          </Drawer>
        ))}
      {drawer === 'orders' && (
        <Drawer title="Your orders" close={close}>
          {!board.orders.length && (
            <Empty title="No orders yet">
              <button className="link" onClick={close}>
                Find something delicious
              </button>
            </Empty>
          )}
          {board.orders.map((o) => (
            <button className="option" key={o.id} onClick={() => p.track(o.id)}>
              <ShoppingBag />
              <div>
                <b>{kitchen(p.session, o.restaurant_id).name}</b>
                <p className="muted fine">
                  {short(o.id)} · {clock(o.created_at)} · {price(o.total)}
                </p>
                <p className="fine">{stage(o)}</p>
              </div>
              <ArrowUpRight />
            </button>
          ))}
        </Drawer>
      )}
    </>
  )
}
