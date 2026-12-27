import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { getMosaicTiles, MosaicSlot } from 'mosaic:runtime'
import { instructions, Status } from '../shipping/orders'
import { exportQueue, remaining } from '../shipping/queue'

export const Route = createFileRoute('/')({ component: DispatchDesk })

const profiles = {
  base: 'Standard',
  warehouse: 'Dispatch team',
  operator: 'Cold packing',
}

function DispatchDesk() {
  const [packed, setPacked] = useState<string[]>([])
  const [download, setDownload] = useState<'ready' | 'busy' | 'failed'>('ready')
  const queue = remaining(packed)
  const next = queue[0]
  const tiles = getMosaicTiles()
  // This indicator describes what actually loaded, including base-only recovery.
  // The server controls membership and access to all four modules.
  const active = tiles.some(tile => tile.operation === 'wrap') ? 'operator' : tiles.length ? 'warehouse' : 'base'
  async function downloadQueue() {
    setDownload('busy')
    try {
      const csv = await exportQueue({ data: packed })
      const link = document.createElement('a')
      link.download = 'packing-queue.csv'
      link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      setDownload('ready')
    } catch {
      setDownload('failed')
    }
  }
  return <main>
    <header>
      <a href="https://mosaic.edgecode.dev">Mosaic</a> / TanStack Start
      <a href="https://github.com/edgefleetinc/mosaic/tree/main/examples/tanstack">Source ↗</a>
    </header>
    <h1>What ships next?</h1>
    <p>Switch packing desks to see how one warehouse handles pickup deadlines and chilled orders.</p>
    <form className="profiles" aria-label="Packing desk" method="post" action="/session">
      {Object.entries(profiles).map(([id, label]) =>
        <button key={id} name="profile" value={id} aria-pressed={id === active}>{label}</button>)}
    </form>
    <section>
      <div className="queueTitle">
        <h2>Packing queue</h2>
        {next && <button onClick={downloadQueue} disabled={download === 'busy'}>Export CSV</button>}
      </div>
      {download === 'failed' && <p role="alert">Export failed. <a href="/">Reload to check your session.</a></p>}
      {next && <p>{instructions(next)}</p>}
      <ol>
        {queue.map(order => <li key={order.id}>{order.product}<Status order={order} /></li>)}
      </ol>
      {next ? <form key={next.id} onSubmit={event => {
        event.preventDefault()
        setPacked([...packed, next.id])
      }}>
        <h3>Before packing {next.product.toLowerCase()}</h3>
        <ul>
          <MosaicSlot name="packing"><li>Verify the delivery address.</li></MosaicSlot>
          {next.chilled && <MosaicSlot name="chilled" />}
        </ul>
        <button>Pack {next.product}</button>
      </form> : <>
        <p>All orders packed.</p>
        <button onClick={() => setPacked([])}>Reset orders</button>
      </>}
    </section>
    <aside>
      <h2>What code loaded?</h2>
      <p>{tiles.length ? `${tiles.length} private modules, in the order Mosaic applies them.`
        : 'Base application only. This desk makes no private requests.'}</p>
      {tiles.map(tile => <div key={tile.id}>
        <strong>{tile.operation}</strong>
        <code>{tile.slot ?? tile.exports.join(', ')}</code>
        <small>{tile.slot ? 'MosaicSlot' : tile.target.split('/').at(-1)}</small>
      </div>)}
      <p>Filter Network by <code>/_mosaic/</code> for private modules. Export CSV calls a TanStack server function with the same ranking. Switching desks resets the queue.</p>
    </aside>
  </main>
}
