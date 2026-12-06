import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Job } from '../types'

const jobs = atom({ plugin: 'progress-band', key: 'jobs' } as const, [] as Job[])

const WIDTH = 24
const POLL_MS = 2000
const DONE_SHOW_MS = 45_000 // a finished job stays this long, then hides
const DONE_DELETE_MS = 3600_000 // ...and its file is removed after this, so it never comes back
const STALL_MIN_MS = 90_000 // never call a job stalled sooner than this
const STALL_FACTOR = 6 // ...or sooner than 6x its usual gap between updates
const STALL_HIDE_MS = 20 * 60_000 // a stalled job hides after this long without movement
const STALE_DELETE_MS = 6 * 3600_000 // ponytail: unfinished files silent this long are removed; no way to know if the writer died

// per-job memory; resets on reload, which only costs ETA accuracy for a few polls
type Sample = { at: number; done: number }
type Track = { done: number; changedAt: number; startedAt: number; samples: Sample[]; finishedAt?: number }
const tracks = new Map<string, Track>()

const dur = (ms: number) => {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.round(s / 60)}m`
  return `${Math.floor(s / 3600)}h${String(Math.round((s % 3600) / 60)).padStart(2, '0')}m`
}

/** median gap between progress samples, 0 when unknown */
const usualGap = (s: Sample[]) => {
  const gaps = s.slice(1).map((x, i) => x.at - s[i].at).sort((a, b) => a - b)
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0
}

/** units per ms over the kept samples, 0 when unknown */
const rate = (s: Sample[]) => (s.length >= 3 ? (s[s.length - 1].done - s[0].done) / (s[s.length - 1].at - s[0].at) : 0)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const home = (await $.process.run(['printenv', 'HOME'])).stdout.trim()
    const dir = `${home}/.claude/progress`

    const poll = async () => {
      const entries = await $.fs.list(dir).catch(() => [])
      const now = await $.clock.now()
      const shown: Job[] = []
      const seen = new Set<string>()

      for (const f of entries) {
        if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
        const id = f.name.slice(0, -5)
        const path = `${dir}/${f.name}`
        let j: { label?: string; done?: number; total?: number; note?: string }
        try {
          j = JSON.parse(await $.fs.read(path))
        } catch {
          continue // half-written: next poll
        }
        seen.add(id)
        const done = Number(j.done) || 0
        const total = Number(j.total) || 0
        const finished = total > 0 && done >= total

        // first sight: trust the file's own time for when it last moved
        let t = tracks.get(id)
        if (!t) {
          t = { done, changedAt: f.mtimeMs, startedAt: f.mtimeMs, samples: [{ at: f.mtimeMs, done }], finishedAt: finished ? f.mtimeMs : undefined }
          tracks.set(id, t)
        } else if (done !== t.done) {
          if (done < t.done) Object.assign(t, { startedAt: now, samples: [] }) // restarted
          t.samples = [...t.samples.slice(-19), { at: now, done }]
          Object.assign(t, { done, changedAt: now, finishedAt: finished ? now : undefined })
        }
        if (finished && t.finishedAt === undefined) t.finishedAt = now

        const base = { id, label: String(j.label ?? id), done, total, note: j.note || undefined }
        if (t.finishedAt !== undefined) {
          const since = now - t.finishedAt
          if (since > DONE_DELETE_MS) await $.fs.remove(path).catch(() => {})
          if (since <= DONE_SHOW_MS) shown.push({ ...base, state: 'done', detail: `took ${dur(t.finishedAt - t.startedAt)}` })
          continue
        }

        const idle = now - t.changedAt
        const stallAfter = Math.max(STALL_MIN_MS, usualGap(t.samples) * STALL_FACTOR)
        if (idle > STALE_DELETE_MS) {
          await $.fs.remove(path).catch(() => {})
        } else if (idle > stallAfter) {
          if (idle <= STALL_HIDE_MS) shown.push({ ...base, state: 'stalled', detail: `stalled ${dur(idle)}` })
        } else {
          const r = rate(t.samples)
          shown.push({ ...base, state: 'running', detail: r > 0 && total > done ? `~${dur((total - done) / r)} left` : '' })
        }
      }
      for (const id of tracks.keys()) if (!seen.has(id)) tracks.delete(id)

      shown.sort((a, b) => a.id.localeCompare(b.id))
      const prev = await read($, jobs)
      if (JSON.stringify(prev) !== JSON.stringify(shown)) await update($, jobs, () => shown)
    }

    await poll()
    $.clock.every(POLL_MS, () => void poll())
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, jobs)
    if (e.props.hasSurvey || list.length === 0) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const pad = Math.max(...list.map(j => j.label.length))
    const color = { running: 'cyan', stalled: 'yellow', done: 'green' } as const

    return (
      <Box flexDirection="column" marginY={1} rowGap={1}>
        {list.map(j => {
          const pct = j.total > 0 ? Math.min(1, j.done / j.total) : 0
          const fill = Math.round(pct * WIDTH)
          return (
            <Box key={j.id}>
              <Text>{j.label.padEnd(pad)} </Text>
              <Text color={color[j.state]}>{'█'.repeat(fill)}</Text>
              <Text dimColor>{'░'.repeat(WIDTH - fill)}</Text>
              <Text color={j.state === 'running' ? undefined : color[j.state]}>
                {' '}
                {j.state === 'done' ? '✓' : `${Math.floor(pct * 100)}%`} {j.done}/{j.total}
              </Text>
              {j.detail ? <Text dimColor> {j.detail}</Text> : null}
              {j.note ? <Text dimColor> · {j.note}</Text> : null}
            </Box>
          )
        })}
      </Box>
    )
  })
}
