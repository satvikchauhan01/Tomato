import { useEffect, useState, type FormEvent } from 'react'
import { ArrowUpRight, Bike, Copy, ShoppingBag, Store, UserPlus } from 'lucide-react'
import { catalog } from '../src/catalog'
import { api, type Actions, type Account } from './model'

const entries = [
  { role: 'customer', label: 'Customer', Icon: ShoppingBag },
  { role: 'restaurant', label: 'Restaurant', Icon: Store },
  { role: 'rider', label: 'Rider', Icon: Bike }
]
type Member = { id: string; username: string; role: string; store_key: string; claimed: boolean }
function Invite({
  actor,
  members,
  entry,
  notify
}: {
  actor: Account
  members: Member[]
  entry: (typeof entries)[number]
  notify: Actions['notify']
}) {
  const { role, label, Icon } = entry
  const [chosen, setChosen] = useState('')
  const [url, setUrl] = useState('')
  const [pending, setPending] = useState(false)
  const options = members.filter((m) => m.role === role)
  if (role === 'restaurant')
    options.sort(
      (a, b) =>
        catalog.findIndex((k) => k.key === a.store_key) - catalog.findIndex((k) => k.key === b.store_key)
    )
  const selected = options.find((m) => m.id === chosen) ?? options[0]
  useEffect(() => {
    if (!url) return
    const timer = window.setTimeout(() => setUrl(''), 300000)
    return () => clearTimeout(timer)
  }, [url])
  async function invite() {
    if (!selected || pending) return
    setChosen(selected.id)
    setPending(true)
    try {
      const { code } = await api<{ code: string }>('portal/access', actor, { actor_id: selected.id })
      setUrl(location.origin + '/' + role + '#access=' + code)
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="invite">
      <h3 className="row">
        <Icon size={19} />
        {label}
      </h3>
      <select
        className="input"
        aria-label={label + ' account'}
        value={selected?.id}
        disabled={pending}
        onChange={(e) => {
          setChosen(e.target.value)
          setUrl('')
        }}
      >
        {options.map((m) => (
          <option key={m.id} value={m.id}>
            {role === 'restaurant' ? catalog.find((k) => k.key === m.store_key)?.name : m.username}
            {m.claimed ? ' · Password set' : ''}
          </option>
        ))}
      </select>
      {selected?.claimed ? (
        <a className="link row" href={'/' + role} target="_blank" rel="noopener">
          Sign in <ArrowUpRight size={16} />
        </a>
      ) : url ? (
        <div className="row wrap">
          <a
            className="link row"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => window.setTimeout(() => setUrl(''), 300)}
          >
            Open {label.toLowerCase()} <ArrowUpRight size={16} />
          </a>
          <button
            className="link"
            aria-label={'Copy ' + label + ' link'}
            title="Copy one-time link"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url)
                notify('One-time link copied. Share it privately.')
              } catch {
                notify('Use the link menu to copy its address.')
              }
            }}
          >
            <Copy size={16} />
          </button>
          <button className="link" disabled={pending} onClick={invite}>
            {pending ? 'Replacing…' : 'Replace link'}
          </button>
        </div>
      ) : (
        <button disabled={!selected || pending} className="chip" onClick={invite}>
          {pending ? 'Creating…' : 'Create ' + label.toLowerCase() + ' link'}
        </button>
      )}
    </div>
  )
}

export function Workspace(a: Actions) {
  const [members, setMembers] = useState<Member[]>([])
  const [add, setAdd] = useState(false)
  const [error, setError] = useState('')
  const [rev, setRev] = useState(0)
  useEffect(() => {
    let alive = true
    function load() {
      api<{ members: Member[] }>('portal/members', a.actor)
        .then((result) => {
          if (alive) {
            setError('')
            setMembers(result.members)
          }
        })
        .catch((e) => {
          if (alive) setError(e.message)
        })
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      alive = false
      window.removeEventListener('focus', load)
    }
  }, [a.actor, rev])
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    a.run(async () => {
      await api('portal/members', a.actor, {
        role: form.get('role'),
        username: String(form.get('username')).trim()
      })
      setRev((n) => n + 1)
      setAdd(false)
      a.notify('Account added. Select it below to create a link.')
    })
  }
  return (
    <section className="workspace">
      <div className="row between wrap">
        <h2>Portal access</h2>
        <button className="link" onClick={() => setAdd(!add)}>
          <UserPlus size={16} />
          {add ? 'Close' : 'Add account'}
        </button>
      </div>
      <p className="muted fine">
        Choose an account, create a link and open it in a new tab. Each link works once for five minutes.
        Match the restaurant to the customer’s order.
      </p>
      {add && (
        <form className="row wrap" onSubmit={create}>
          <select className="input" aria-label="New account role" name="role">
            <option value="customer">Customer</option>
            <option value="rider">Rider</option>
          </select>
          <input
            className="input"
            required
            minLength={3}
            maxLength={32}
            name="username"
            aria-label="New username"
            placeholder="Username"
          />
          <button disabled={a.busy} className="primary auto">
            Add to workspace
          </button>
        </form>
      )}
      {error ? (
        <div className="error row">
          {error}
          <button onClick={() => setRev((n) => n + 1)}>Retry</button>
        </div>
      ) : (
        <div className="invite-grid">
          {entries.map((entry) => (
            <Invite key={entry.role} entry={entry} members={members} actor={a.actor} notify={a.notify} />
          ))}
        </div>
      )}
    </section>
  )
}
