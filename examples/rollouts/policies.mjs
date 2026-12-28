import catalog from './catalog.json' with { type: 'json' }

// Operator input only. A signed-in app can read its own selection.
/** @returns {import('@edgecode/mosaic/rollout').RolloutPlan} */
export function planFor(input) {
  const allowed = ['t_17']
  switch (input) {
    case 'off': return { rule: null, allowed: [] }
    case 'hotfix': return { rule: { kind: 'user', subject: 'user_290' }, allowed }
    case 'split': return { rule: { kind: 'experiment', key: catalog.experimentKey }, allowed }
  }
  if (!Array.isArray(input?.allowed)) throw new Error('Unknown policy')
  return {
    rule: { kind: 'canary', key: catalog.canaryKey, percent: input.percent },
    allowed: [...input.allowed],
  }
}
