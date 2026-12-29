// Allow only public dashboard destinations through sign-in. Other URL fragments
// stay in the browser. The dashboard also checks tile IDs against its catalog.
export function canaryLink(hash: string) {
  return hash.length <= 256 ? /^#canary=(0|[1-9]\d?|100)&tiles=([\w,-]+)$/.exec(hash) : null
}

export function dashboardLink(hash: unknown) {
  return typeof hash === 'string' && (hash === '#signal' || canaryLink(hash)) ? hash : ''
}
