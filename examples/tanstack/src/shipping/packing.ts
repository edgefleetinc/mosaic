// A private helper. Its implementation is bundled into the authorized module.
export function coldPacking(chilled: boolean) {
  const minutes = chilled ? 25 : 0
  return { minutes, note: `Reserve ${minutes} minutes for insulated packaging.` }
}
