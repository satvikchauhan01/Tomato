import { useEffect, useState } from 'react'
import { LiveMap } from './LiveMap'
import { ArrowRight, Check, Clock3, MapPin, Radio, MessageCircle } from 'lucide-react'
import {
  type Actions,
  type Tracking,
  type Account,
  api,
  changeStatus,
  stage,
  active,
  price,
  short,
  kitchen,
  address
} from './model'
import { Drawer } from './ui'

function useStream(id: string, account: Account, enabled: boolean) {
  const [value, setValue] = useState<Tracking>()
  const [sync, setSync] = useState('Connecting…')
  useEffect(() => {
    if (!enabled) return
    let timer: number
    const controller = new AbortController()
    async function connect() {
      try {
        const response = await fetch('/api/orders/' + id + '/track', {
          headers: { Authorization: 'Bearer ' + account.token },
          signal: controller.signal
        })
        if (!response.ok || !response.body) {
          if ([401, 403, 404].includes(response.status)) {
            if (response.status === 401)
              window.dispatchEvent(new CustomEvent('session-expired', { detail: account.token }))
            setValue(undefined)
            setSync('Access ended')
            return
          }
          throw new Error()
        }
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = ''
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += value
          const messages = buffer.split('\n\n')
          buffer = messages.pop()!
          for (const msg of messages) {
            const raw = msg.split('data: ')[1]
            if (!raw) continue
            const order = JSON.parse(raw) as Tracking
            setValue(order)
            setSync(active(order) ? 'Live' : 'Closed')
            if (!active(order)) return
          }
        }
      } catch {
        if (controller.signal.aborted) return
      }
      if (!controller.signal.aborted) {
        setSync('Reconnecting…')
        timer = window.setTimeout(connect, 2000)
      }
    }
    void connect()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [id, account, enabled])
  return { value, sync }
}

type Report = {
  offers: { id: string; state: string; distance_m: number; surge: boolean }[]
  delay: { code: string; evidence: string }
}
export function TrackingDrawer({
  a,
  id,
  close,
  admin
}: {
  a: Actions
  id: string
  close: () => void
  admin: boolean
}) {
  const account = a.actor
  const { value: o, sync } = useStream(id, account, true)
  const [answer, setAnswer] = useState<{ time: string; text: string; state: string }>()
  const [report, setReport] = useState<Report>()
  const [error, setError] = useState('')
  const record = a.board.orders.find((item) => item.id === id)
  useEffect(() => {
    if (!admin) return
    let active = true
    api<Report>('admin/orders/' + id + '/diagnostics', account)
      .then((r) => {
        if (active) {
          setError('')
          setReport(r)
        }
      })
      .catch((e) => {
        if (active) {
          setReport(undefined)
          setError(e.message)
        }
      })
    return () => {
      active = false
    }
  }, [admin, id, account, record?.pending_until, record?.status, record?.rider_id, o?.online])
  const run = (fn: () => Promise<void>) =>
    a.run(async () => {
      setError('')
      try {
        await fn()
      } catch (e) {
        setError((e as Error).message)
      }
    })
  if (!o)
    return (
      <Drawer title={'Order ' + short(id)} close={close}>
        <p>{sync}</p>
      </Drawer>
    )
  const k = kitchen(a.session, o.restaurant_id)
  const assigned = !!o.rider_id
  const supportState = [o.status, o.paid, o.rider_id, o.online, o.offer_expires_at].join('/')
  const next = o.status === 'READY' || o.status === 'PICKED_UP' ? 'Rider' : 'Restaurant'
  const steps = ['Placed', 'Preparing', 'Ready', 'Picked up', 'Delivered']
  const idx = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'].indexOf(o.status)
  return (
    <Drawer
      title={'Order ' + short(id)}
      close={close}
      footer={
        active(o) ? (
          <>
            {error && <p className="error">{error}</p>}
            {!admin && !o.paid ? (
              <button
                className="primary"
                disabled={a.busy}
                onClick={() =>
                  run(async () => {
                    await api('store/orders/' + id + '/pay', account, {})
                  })
                }
              >
                Retry mock payment
              </button>
            ) : a.session.guest ? (
              <button className="primary" onClick={() => a.switchRole(next)}>
                Open {next.toLowerCase()} dashboard <ArrowRight />
              </button>
            ) : (
              <button className="primary" onClick={close}>
                Done
              </button>
            )}
            {(o.status === 'PLACED' || (admin && idx >= 1 && idx < 3)) && (
              <button
                className="link full"
                disabled={a.busy}
                onClick={() => {
                  if (window.confirm('Cancel this order?'))
                    run(async () => {
                      await changeStatus(o, account, 'CANCELLED')
                    })
                }}
              >
                Cancel order
              </button>
            )}
          </>
        ) : undefined
      }
    >
      <div className="row between">
        <h2>{stage(o)}</h2>
        <span className="green row fine">
          <Radio size={16} />
          {sync}
        </span>
      </div>
      <p className="muted spaced">
        {k.name} · {price(o.total)} · {o.paid ? 'Paid' : 'Unpaid'}
      </p>
      {idx !== -1 && (
        <div className="steps">
          {steps.map((text, i) => (
            <span key={text} className={idx >= i ? 'done' : ''}>
              <i>{idx >= i && <Check size={13} />}</i>
              {text}
            </span>
          ))}
        </div>
      )}
      {active(o) && (
        <>
          <LiveMap
            pickup={k}
            drop={o.dropoff}
            rider={o.online ? o.rider_location : null}
            picked={idx === 3}
          />
          <div className="row spaced">
            <Clock3 size={20} />
            <strong>
              {o.eta_seconds != null
                ? 'ETA · ' + Math.ceil(o.eta_seconds / 60) + ' min'
                : assigned
                  ? 'Rider location unavailable'
                  : idx === 2
                    ? 'Waiting for a rider'
                    : 'ETA available after rider assignment'}
            </strong>
          </div>
          <p className="fine muted">
            The dashed line connects stops directly.{' '}
            {!assigned && a.session.guest ? 'Switch roles to progress this demo order.' : ''}
          </p>
        </>
      )}
      <p className="spaced row">
        <MapPin size={18} />
        {address(record ?? o)}
      </p>
      <div className="block">
        {o.items.map((item) => (
          <p className="between row" key={item.name}>
            <b>
              {item.quantity} × {item.name}
            </b>
            <span>{price(item.quantity * item.unit_price)}</span>
          </p>
        ))}
      </div>
      {admin ? (
        <div className="block">
          <h3>Dispatch diagnostics</h3>
          {report ? (
            <>
              <p>{report.delay.evidence}</p>
              {report.offers.map((f) => (
                <p className="row between" key={f.id}>
                  <b>{f.state}</b>
                  {f.distance_m} m {f.surge ? '· Surge' : ''}
                </p>
              ))}
              {!report.offers.length && <p className="muted">No offers sent yet.</p>}
            </>
          ) : (
            <p>{error || 'Loading history…'}</p>
          )}
        </div>
      ) : (
        <div className="block">
          <h3 className="row">
            <MessageCircle size={18} />
            Order support
          </h3>
          <div className="row wrap">
            {['Where is my order?', 'Why is it late?'].map((q) => (
              <button
                key={q}
                disabled={a.busy}
                className="chip"
                onClick={() =>
                  run(async () => {
                    const reply = await api<{ answer: string; status: string }>('support/ask', account, {
                      order_id: id,
                      question: q
                    })
                    if (reply.status === o.status)
                      setAnswer({
                        state: supportState,
                        text: reply.answer,
                        time: new Date().toLocaleTimeString('en-IN')
                      })
                  })
                }
              >
                {q}
              </button>
            ))}
          </div>
          {answer?.state === supportState && (
            <div aria-live="polite">
              <small className="muted">Answered at {answer.time}</small>
              <p>{answer.text}</p>
            </div>
          )}
          {!active(o) && error && <p className="error">{error}</p>}
        </div>
      )}
    </Drawer>
  )
}
