import { useEffect, useMemo, useState } from 'react'
import { prepareSamplePreview } from '../engine.ts'
import { Problem } from '../model.ts'
import type { Board, Client, Draft, Preview, Rollout } from '../model.ts'
import { message, sameWorkspace } from './shared'

type Proposal = { id: string, action: 'publish', draft: Draft }
type Result = { edit: Proposal, data?: Preview, error?: string, retryable?: boolean, conflict?: boolean }
type Prepared = { board: Board, key?: string, preview?: Awaited<ReturnType<typeof prepareSamplePreview>> }

function useSample(board: Board | undefined, key: string | undefined, edit?: Proposal) {
  const [prepared, setPrepared] = useState<Prepared>()
  useEffect(() => {
    if (!board?.coverage.samples || key === '') {
      setPrepared(undefined)
      return
    }
    let active = true
    prepareSamplePreview(board, key).then(preview => {
      if (active) setPrepared({ board, key, preview })
    }, () => { if (active) setPrepared({ board, key }) })
    return () => { active = false }
  }, [board, key])
  return useMemo(() => {
    if (!edit || !board?.coverage.samples) return
    // Don't also send a preview request while compiling a new sample key.
    if (prepared?.board !== board || prepared.key !== key) return null
    if (!prepared.preview) return
    try { return { edit, data: prepared.preview(edit) } }
    catch (error) { return { edit, error: message(error) } }
  }, [board, key, edit, prepared])
}

function sameTarget(previous: Proposal, next: Proposal) {
  const prior = previous.draft.plan.rule
  const rule = next.draft.plan.rule
  return previous.id === next.id && (rule.kind === 'user'
    ? prior.kind === 'user' && rule.subject === prior.subject
    : prior.kind === rule.kind && rule.key === prior.key)
}

// Keep one calculation in flight and queue only the newest input. The
// private operator API is limited to ten reads/s even during a long drag.
// The browser sandbox goes straight to its local matcher on each change.
function usePreviewQueue(client: Client, board?: Board, edit?: Proposal) {
  const [result, setResult] = useState<Result & { queue: (input?: Proposal) => void }>()
  const id = edit?.id
  const enqueue = useMemo(() => {
    let latest: Proposal | undefined
    let busy = false
    let earliest = 0
    let timer: ReturnType<typeof setTimeout>
    async function send() {
      if (!board || !latest) return
      const input = latest
      busy = true
      earliest = performance.now() + (client.mode === 'server' ? 100 : 0)
      try {
        const data = await client.request({ kind: 'preview', edit: input, expected: board.version })
        if (latest) setResult({ queue: schedule, edit: input, data })
      } catch (error) {
        if (latest !== input) return
        const retryable = !(error instanceof Problem) || error.status >= 500 || error.status === 429
        const conflict = error instanceof Problem && error.status === 409
        setResult(previous => ({
          queue: schedule, edit: input, error: message(error), retryable, conflict,
          data: (retryable || conflict) && previous?.queue === schedule && sameTarget(previous.edit, input)
            ? previous.data : undefined,
        }))
      } finally {
        busy = false
        if (latest !== input) schedule(latest)
      }
    }
    function schedule(input?: Proposal) {
      latest = input
      clearTimeout(timer)
      if (busy || !input) return
      const delay = earliest - performance.now()
      if (delay > 0) timer = setTimeout(send, delay)
      else void send()
    }
    return schedule
  }, [client, board, id])
  useEffect(() => {
    if (!edit) setResult(undefined)
    enqueue(edit)
    return () => enqueue()
  }, [enqueue, edit])
  // Hold a confirmed value only during the same continuous edit. Never show
  // another subject's assignment, or bring back a discarded preview.
  if (edit && result?.queue === enqueue && sameTarget(result.edit, edit)) return result
}

// A saved draft or paused rollout has no live assignments to fall back to
// when another rollout changes. Hold its confirmed preview while recalculating.
function useSavedPreview(board?: Board, current?: Rollout, confirmed?: Preview) {
  const [last, setLast] = useState<{ board: Board, data: Preview }>()
  useEffect(() => {
    if (!board || !current || (current.status !== 'draft' && current.status !== 'paused')) setLast(undefined)
    else if (confirmed) setLast({ board, data: confirmed })
  }, [board, current, confirmed])
  if (!last || !board || !current || !sameWorkspace(last.board, board) ||
    last.board.coverage.total !== board.coverage.total || last.data.rollout.id !== current.id ||
    JSON.stringify(last.data.rollout.plan) !== JSON.stringify(current.plan)) return
  return last.data
}

// The graph, account matrix and editor always render the same snapshot.
// Reviews do their own version-checked read, independent of this preview.
export function useProjection(client: Client, board?: Board, id?: string, editing?: Draft, previous?: Preview) {
  const [attempt, setAttempt] = useState(0)
  const row = board?.items.find(item => item.rollout.id === id)
  const current = row?.rollout
  const draft = editing ?? current
  const plan = draft?.plan
  const name = draft?.name.trim() || 'Preview'
  const changed = !!draft && (!current || current.name !== draft.name ||
    JSON.stringify(current.plan) !== JSON.stringify(plan))
  const proposed = changed || current?.status !== 'live'
  const rule = plan?.rule
  const incomplete = rule?.kind === 'user' && !rule.subject.trim() ? 'Enter an account ID to preview the hotfix.'
    : rule && rule.kind !== 'user' && !rule.key.trim() ? 'Enter an assignment key to preview the rollout.'
    : plan && !plan.allowed.length ? 'Select at least one function.' : undefined
  const edit = useMemo<Proposal | undefined>(() => id && plan && !incomplete && current?.status !== 'archived'
    ? { id, action: 'publish', draft: { name, plan } } : undefined,
  [id, plan, name, incomplete, current?.status, attempt])
  const request = proposed ? edit : undefined
  const local = useSample(id ? board : undefined, rule && rule.kind !== 'user' ? rule.key : undefined, request)
  const queued = usePreviewQueue(client, board, local === undefined ? request : undefined)
  const result: Result | undefined = local ?? queued
  const exact = request && result?.edit === request ? result : undefined
  const pending = !!request && !exact
  const confirmed = exact?.error ? undefined : exact?.data
  const saved = useSavedPreview(board, current, changed ? undefined : confirmed)
  // Editing a key re-buckets the entire audience. Keep the visible chart
  // while that happens, but never reuse a different hotfix subject.
  const prior = previous?.rollout.plan.rule
  const changingKey = rule && rule.kind !== 'user' && prior?.kind === rule.kind && prior.key !== rule.key
  const retained = changed ? result?.data ?? (changingKey ? previous : undefined) : saved
  const conflict = !!exact?.conflict
  const data = confirmed ?? (pending || exact?.retryable || conflict ? retained : undefined)
  return {
    row, changed, proposed, edit, data, pending, conflict,
    error: incomplete ?? exact?.error,
    retry: exact?.retryable ? () => setAttempt(n => n + 1) : undefined,
    ready: !!edit && (!proposed || !!confirmed),
  }
}

export type Projection = ReturnType<typeof useProjection>
