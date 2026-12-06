import type { EngineInterface, Register } from 'claude-code'

// The cheaper, faster model easy tasks go to.
const CHEAP = 'haiku'
// Past this much context, stay on the session's model: Haiku's window is smaller,
// and re-reading a long conversation on a new model costs more than it saves.
const MAX_CONTEXT_FOR_CHEAP = 120_000
const STORE_KEY = 'enabled'

export type Tier = 'easy' | 'hard'
export type Decision = { tier: Tier; reason: string }

const EASY =
  /\b(typos?|misspell\w*|spelling|rename[sd]?|renaming|re-?format\w*|formatting|indent\w*|whitespace|trailing spaces?|lint\w*|prettier|black|gofmt|comments?|docstrings?|bump (the )?version|small (edit|change|fix|tweak)|one[- ]line\w*|wording|capitali[sz]\w*|sort (the )?imports|unused imports?|fix (the )?import|change .{1,40} to )\b/i
const HARD =
  /\b(plan\w*|architect\w*|design\w*|refactor\w*|implement\w*|build|feature|migrat\w*|integrat\w*|across|multiple files|multi-?file|whole (repo|project|codebase)|system|debug\w*|investigat\w*|root cause|why does|performance|optimi[sz]\w*|security|test suite|end[- ]to[- ]end|mod for|from scratch|research|compare|strategy)\b/i

/** A quick judgement from the words alone; undefined when they don't settle it. */
export function judgeByWords(text: string): Decision | undefined {
  const t = text.trim()
  const hard = HARD.exec(t)
  const easy = EASY.exec(t)
  if (t.length > 700) return { tier: 'hard', reason: 'long, detailed request' }
  if (hard) return { tier: 'hard', reason: `mentions “${hard[0].toLowerCase()}”` }
  if (easy && t.length < 400) return { tier: 'easy', reason: `small task (“${easy[0].toLowerCase()}”)` }
  return undefined
}

/** Short follow-ups ("yes", "go on", "do it") keep the previous turn's route. */
const isFollowUp = (text: string) => text.trim().length < 25 && !EASY.test(text) && !HARD.test(text)

async function judge($: EngineInterface, text: string): Promise<Decision> {
  const byWords = judgeByWords(text)
  if (byWords) return byWords
  try {
    const label = await $.model.classify(
      'Classify this coding-assistant task.\n' +
        'easy = a small, local change: fix a typo, rename files or symbols, a small edit, formatting, a one-line fix.\n' +
        'hard = planning, architecture, design, a feature touching several files, debugging, research.\n\n' +
        `Task:\n${text.slice(0, 2000)}`,
      ['easy', 'hard'],
      { model: CHEAP },
    )
    if (label === 'easy') return { tier: 'easy', reason: 'judged a small, local task' }
    if (label === 'hard') return { tier: 'hard', reason: 'judged a larger task' }
  } catch {
    // No answer: stay safe.
  }
  return { tier: 'hard', reason: 'unclear, so kept on the strongest model' }
}

/** "claude-opus-5-5" → "Opus 5.5"; "haiku" → "Haiku". */
export function prettyModel(id: string): string {
  const m = /(opus|sonnet|haiku|fable)(?:-(\d+)(?:-(\d+))?)?/i.exec(id)
  if (!m || !m[1]) return id
  const family = m[1][0]!.toUpperCase() + m[1].slice(1).toLowerCase()
  return m[2] ? `${family} ${m[2]}${m[3] && m[3].length <= 2 ? `.${m[3]}` : ''}` : family
}

// Per turn of the main conversation: the decision, and the model its requests named.
const turns = new Map<string, Decision & { model?: string; skipped?: string }>()
let previous: Decision | undefined

async function isEnabled($: EngineInterface) {
  return (await $.store.get(STORE_KEY)) !== false
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'model-route',
      description: 'Route easy tasks to Haiku and hard ones to the strongest model (on | off; no argument shows the state)',
      argumentHint: 'on | off',
    })
    $.ui.status((await isEnabled($)) ? 'Model route: on' : undefined)
    return started
  })

  on('command.run', { command: 'model-route' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'on' || arg === 'off') {
      await $.store.set(STORE_KEY, arg === 'on')
      $.ui.status(arg === 'on' ? 'Model route: on' : undefined)
      return {
        text:
          arg === 'on'
            ? `Model routing is on: easy tasks go to ${prettyModel(CHEAP)}, hard ones stay on the session's model.`
            : "Model routing is off: every task uses the session's model.",
      }
    }
    return { text: `Model routing is ${(await isEnabled($)) ? 'on' : 'off'}. Use /model-route on or /model-route off.` }
  })

  // Judge each task of the main conversation as it starts.
  on('turn.start', async ($, e, next) => {
    if (e.agentId || !(await isEnabled($))) return next(e)
    const text = e.text.trim()
    let d: Decision & { skipped?: string }
    if (previous && isFollowUp(text)) d = { ...previous, reason: `follow-up, ${previous.reason}` }
    else d = await judge($, text)
    if (d.tier === 'easy') {
      try {
        const tokens = (await $.session.usage()).context.tokens ?? 0
        if (tokens > MAX_CONTEXT_FOR_CHEAP) {
          d = { tier: 'hard', reason: `${d.reason}, but the conversation is long (${Math.round(tokens / 1000)}k tokens)`, skipped: 'long' }
        }
      } catch {
        // No usage reading: route as judged.
      }
    }
    previous = { tier: d.tier, reason: d.reason.replace(/^follow-up, /, '') }
    turns.set(e.turnId, d)
    return next(e)
  })

  // Each model request of a routed turn: easy ones go to the cheap model.
  on('turn.step', async function* ($, e, next) {
    const d = e.agentId ? undefined : turns.get(e.turnId)
    if (!d) return yield* next(e)
    const model = d.tier === 'easy' ? CHEAP : e.model
    d.model = model
    return yield* next(model === e.model ? e : { ...e, model })
  })

  // A label under the answer: which model handled the task, and why.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const d = e.agentId ? undefined : turns.get(e.turnId)
    if (!d) return done
    turns.delete(e.turnId)
    const who = prettyModel(d.model ?? (await $.session.model()))
    const label = `${d.tier === 'easy' ? '⚡' : '🧠'} ${who} · ${d.tier}: ${d.reason}`
    $.ui.status(`Model route: last task → ${who} (${d.tier})`)
    return { ...done, text: label }
  })
}
