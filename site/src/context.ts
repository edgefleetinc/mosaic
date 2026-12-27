import type { MosaicContext } from '@edgecode/mosaic'

export const profiles = {
  Default: {},
  Organization: { org: 'o2' },
  User: { user: 'u7', org: 'o2' },
}
export type Profile = keyof typeof profiles
let profile: Profile = 'Default'

// Synthetic public examples in a browser tab. No real account information.
export function select(next: Profile) { profile = next }
export const context: MosaicContext = { current: () => profiles[profile] }
