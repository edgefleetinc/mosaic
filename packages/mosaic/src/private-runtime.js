import * as React from 'react'
import * as jsx from 'react/jsx-runtime'
import { reportTileFailure } from './report.js'
import { describeTile } from './protocol.js'

// Each browser boundary falls through to the next layer once. During SSR,
// render failures belong to the host's request/stream error handler.
class Boundary extends React.Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { reportTileFailure(this.props.onFailure, this.props.tile, 'render', 'fallback') }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

function component(tile, implementation, lower, onFailure) {
  return function MosaicComponent(props) {
    const fallback = lower ? React.createElement(lower, props) : null
    return React.createElement(Boundary, { tile, onFailure, fallback }, React.createElement(implementation, props))
  }
}

// Calls are synchronous. An outer wrapper must not take the blame for a
// lower layer's exception or report it twice, even when it came from base.
function invocationChain(onFailure) {
  let calling
  return (implementation, tile) => function mosaicInvocation(...args) {
    const parent = calling
    const frame = calling = {}
    try {
      return implementation(...args)
    } catch (error) {
      if (parent) parent.delegated = error
      if (tile && !(Object.hasOwn(frame, 'delegated') && Object.is(error, frame.delegated))) {
        reportTileFailure(onFailure, tile, 'invoke', 'failed')
      }
      throw error
    } finally {
      calling = parent
    }
  }
}

// Factories are immutable and safe to share. Their results and delegation
// chains only live as long as this request (or browser document).
export function compose(snapshot, tiles, onFailure) {
  const targets = new Map()
  const slots = new Map()
  const invoke = invocationChain(onFailure)
  function initialize(tile, lower) {
    try {
      const result = tile.factory(React, jsx, lower && (() => lower))
      const entries = Object.entries(result)
      if (!entries.length || entries.some(([name, value]) =>
        typeof value !== 'function' || (lower ? !Object.hasOwn(lower, name) : name !== 'default'))) {
        throw new Error('Invalid Mosaic export')
      }
      return result
    } catch {
      reportTileFailure(onFailure, tile, 'load', 'fallback')
    }
  }
  for (const tile of tiles) {
    if (tile.slot) {
      const addition = initialize(tile)
      if (!addition) continue
      const items = slots.get(tile.slot) ?? []
      const Item = component(tile, addition.default, null, onFailure)
      items.push(React.createElement(Item, { key: tile.id }))
      slots.set(tile.slot, items)
    } else {
      const layers = targets.get(tile.target) ?? []
      layers.push(tile)
      targets.set(tile.target, layers)
    }
  }

  const resolved = new Map()
  function implementations(target, base) {
    const layers = targets.get(target)
    if (!layers) return base
    if (resolved.has(target)) return resolved.get(target)
    let layer = Object.create(null)
    for (const [name, value] of Object.entries(base)) {
      layer[name] = typeof value === 'function' && !isComponent(name) ? invoke(value) : value
    }
    for (const tile of layers) {
      const lower = Object.freeze(layer)
      const module = initialize(tile, lower)
      if (!module) continue
      layer = Object.assign(Object.create(null), lower)
      for (const [name, value] of Object.entries(module)) {
        layer[name] = isComponent(name)
          ? component(tile, value, lower[name], onFailure)
          : invoke(value, tile)
      }
    }
    resolved.set(target, Object.freeze(layer))
    return layer
  }

  return { snapshot, implementations, slots, tiles: Object.freeze(tiles.map(describeTile)) }
}

const isComponent = name => /^[A-Z]/.test(name)

export function bind(current, target, base, name) {
  return function MosaicExport(...args) {
    const implementation = current().implementations(target, base)[name]
    return isComponent(name) ? React.createElement(implementation, args[0]) : implementation(...args)
  }
}

export function components(current) {
  function MosaicHead() {
    return React.createElement('meta', { name: 'mosaic-snapshot', content: current().snapshot })
  }

  function MosaicSlot({ name, children }) {
    return React.createElement(React.Fragment, null, children, current().slots.get(name))
  }

  return { MosaicHead, MosaicSlot }
}
