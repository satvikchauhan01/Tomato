import { Bike, House, Store } from 'lucide-react'
import type { Pin } from './mapRoute'

export const labels = { rider: 'Rider', kitchen: 'Pickup', customer: 'Drop-off' }
const icons = { rider: Bike, kitchen: Store, customer: House }

export function DeliveryPin({ kind }: Pick<Pin, 'kind'>) {
  const Icon = icons[kind]
  return (
    <span className={'delivery-pin ' + kind}>
      <Icon size={17} aria-hidden />
      <span>{labels[kind]}</span>
    </span>
  )
}
