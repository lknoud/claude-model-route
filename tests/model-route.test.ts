import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { judgeByWords, prettyModel } from '../hooks/register'

const STRONG = 'claude-opus-5-5'

/** The engine beneath: a session on the strongest model, a store, and requests it records. */
function engine(on: On, sent: string[], store: Record<string, unknown> = {}) {
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: store[(e as { key: string }).key] }) as never)
  on('store.set', (_, e) => {
    const { key, value } = e as { key: string; value: unknown }
    store[key] = value
    return { value: undefined } as never
  })
  on('session.usage', () => ({ value: { context: { tokens: 20_000, window: 200_000 } } }) as never)
  on('session.model', () => ({ value: STRONG }))
  on('model.classify', () => ({ value: 'hard' }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_, e) {
    sent.push(e.model)
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
  on('turn.complete', () => ({ text: 'ok' }))
}

/** One task of the main conversation: start, one model request, end; resolves to the label. */
async function task($: Engine, turnId: string, text: string) {
  await $.turn.start({ text, turnId })
  const stream = $.turn.step({ turnId, index: 0, model: STRONG, messageCount: 3 })
  for await (const _ of stream) void _
  await stream.result
  const done = await $.turn.complete({ turnId, reason: 'answer', answer: 'ok', durationMs: 10, isAborted: false } as never)
  return done.text
}

test('an easy task goes to Haiku, a hard one stays on the strongest model, each labelled', async ($, on) => {
  const sent: string[] = []
  engine(on, sent)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const easy = await task($, 't1', 'Fix the typo in README.md: "teh" should be "the"')
  const hard = await task($, 't2', 'Plan the architecture for a multi-file auth feature with tests')

  expect(sent).toEqual(['haiku', STRONG])
  expect(easy).toBe('⚡ Haiku · easy: small task (“typo”)')
  expect(hard).toBe('🧠 Opus 5.5 · hard: mentions “plan”')
})

test('/model-route off leaves every task on the session model', async ($, on) => {
  const sent: string[] = []
  engine(on, sent)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const off = await $.command.run({
    command: 'model-route',
    args: 'off',
    origin: { kind: 'user' },
    presentation: { isFullscreen: false, columns: 100 },
  } as never)
  expect(off.text).toContain('off')

  const label = await task($, 't3', 'Rename utils.js to helpers.js')
  expect(sent).toEqual([STRONG])
  expect(label).toBe('ok')
})

test('the words alone settle the clear cases', () => {
  expect(judgeByWords('reformat this file with prettier')?.tier).toBe('easy')
  expect(judgeByWords('rename the files in src/ to kebab-case')?.tier).toBe('easy')
  expect(judgeByWords('implement OAuth login across the app')?.tier).toBe('hard')
  expect(judgeByWords('what does this function return?')).toBeUndefined()
  expect(prettyModel('claude-sonnet-5-5')).toBe('Sonnet 5.5')
})
