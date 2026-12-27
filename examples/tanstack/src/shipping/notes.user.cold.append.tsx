import { useState } from 'react'

export default function ColdNote() {
  const [checked, setChecked] = useState(false)
  return <li>
    <label>
      <input type="checkbox" required checked={checked} onChange={event => setChecked(event.target.checked)} />
      {checked ? 'Gel packs confirmed' : 'Add gel packs before packing'}
    </label>
  </li>
}
