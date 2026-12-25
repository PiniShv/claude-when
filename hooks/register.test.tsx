import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { clock, label } from './register'

type Driver = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]
type Surface = 'terminal' | 'desktop' | 'vscode'
type Component = 'UserMessage' | 'AssistantMessage'
// The open conversation: its id, its transcript, and how the disk is. An old Claude Code does not say where the transcript is.
type Chat = { id: string; text?: string; isOld?: boolean; delay?: number; isCut?: boolean }
type Reply = { pieces?: string[]; thinking?: string; each?: number; id?: string; asked?: string; answered?: string; effort?: 'low' | 'high'; agentId?: string }

const START = new Date(2026, 10, 21, 19, 0, 0).getTime()
const APPS = ['desktop', 'vscode'] as const
const OPUS = 'claude-opus-5-6'
const MIB = 1024 * 1024
const MESSAGE = 'What Claude Code draws.'

let n = 0
const newUuid = () => `${String(++n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`
const newMessageId = () => `msg_01TeSt${++n}`

const saved = (row: Record<string, unknown>, at = START) => `${JSON.stringify({ timestamp: new Date(at).toISOString(), ...row })}\n`
const savedPrompt = (uuid: string, content: unknown, at = START) => saved({ type: 'user', uuid, message: { content } }, at)
const savedReply = (id: string, uuid: string, part: object, at = START, model = OPUS, effort = 'high') =>
  saved({ type: 'assistant', uuid, effort, message: { id, model, content: [part] } }, at)
const filler = (size: number) => saved({ type: 'progress', filler: 'x'.repeat(size) })

const mountRow = ($: Driver, surface: Surface, component: Component, requestId: string, text: string, more = {}) =>
  component === 'UserMessage'
    ? $.ui.mount({ plugin: 'when', surface, component, requestId, props: { text, origin: { kind: 'composer' }, isExpanded: false, ...more } })
    : $.ui.mount({ plugin: 'when', surface, component, requestId, props: { text, isFirstOfReply: true, ...more } })

// The line above a row, or undefined when the row has none. The message itself is there in any case, and it is the last text.
const lineIn = async (row: Awaited<ReturnType<typeof mountRow>>) => {
  const [message, line] = (await row.findAll({ type: 'Text' })).map(({ text }) => text).reverse()
  expect(message).toBe(MESSAGE)

  return line
}
const lineAbove = async (...args: Parameters<typeof mountRow>) => {
  const row = await mountRow(...args)
  const line = await lineIn(row)
  await row.unmount()

  return line
}

// Claude Code beneath the mod, in the order of the real one: a message is announced under its id, then the terminal draws
// it, and a moment later it is in the transcript.
const engine = ($: Driver, on: On, chat: Chat = { id: newUuid() }) => {
  const time = mock.clock(on, { now: START })
  const contexts: string[] = []
  const reads: number[] = []
  let redraws = 0
  let step: Required<Omit<Reply, 'agentId'>> & Reply & { uuid: string }

  on('session.id', () => ({ value: chat.id }))

  if (!chat.isOld) {
    const path = () => `/transcripts/${chat.id}.jsonl`
    on('session.info', () => ({ value: { transcriptPath: path() } }))
    on('fs.stat', async (_, e) => {
      await (chat.delay && time.sleep(chat.delay))

      if (chat.text === undefined || e.path !== path()) {
        throw new Error('no such file')
      }

      return { value: { kind: 'file' as const, size: chat.text.length, mtimeMs: 0, isLink: false } }
    })
    on('fs.read', (_, e) => {
      reads.push(e.length ?? Infinity)

      if (e.path !== path() || (chat.isCut && e.offset)) {
        throw new Error('the disk is gone')
      }

      return { value: chat.text!.slice(e.offset, (e.offset ?? 0) + (e.length ?? Infinity)) }
    })
  }

  on('prompt.submit', (_, e) => {
    contexts.push(...(e.context ?? []))

    return { text: e.text }
  })
  on('ui.invalidate', (_, e, next) => {
    redraws++

    return next(e)
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>{MESSAGE}</Text>
  })

  const save = (row: string) => void time.sleep(300).then(() => (chat.text = (chat.text ?? '') + row))
  const submit = (text: string, more: { turnId?: string; context?: string[] } = {}) =>
    $.prompt.submit({ text, wait: false, origin: { kind: 'composer' }, ...more })

  // A prompt starts a turn: at once, or, when it had to wait for Claude, some time after it was sent. Those that waited
  // together are one: the id is the last one's, the time the first one's.
  const start = async (text: string, uuid: string, sentAtMs: number, mergedSendUuids?: string[]) => {
    const door = text.startsWith('/') ? 'command' : 'prompt'
    await $.session.append({ door, uuid, origin: { kind: 'composer' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } })
    save(saved({ type: 'user', uuid, sentAtMs, mergedSendUuids, message: { content: text } }, time.now()))
  }
  const prompt = async (text: string, uuid = newUuid()) => {
    const sentAtMs = time.now()
    await submit(text)
    await start(text, uuid, sentAtMs)

    return uuid
  }
  // Claude takes a prompt that waited in the middle of its turn. Only the transcript knows the id by which an app drew it.
  const take = async (text: string, uuid: string, sentAt: number, ownId: string) => {
    const content = [{ type: 'text' as const, text: `The user sent a new message while you were working:\n${text}` }]
    await $.session.append({ door: 'delivery', uuid, origin: { kind: 'composer' }, message: { type: 'attachment', name: 'queued_command', role: 'user', content } })
    save(saved({ type: 'attachment', uuid, attachment: { type: 'queued_command', source_uuid: ownId, prompt: text } }, sentAt))
  }

  on('turn.step', async function* () {
    const { pieces, thinking, each, id, uuid, answered, effort, agentId } = step
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: answered }
    const keep = async (row: string, part: { type: 'text'; text: string } | { type: 'thinking'; thinking: string; signature: string }) => {
      await $.session.append({ door: 'response', uuid: row, agentId, origin: { kind: 'model', model: answered }, message: { type: 'assistant', role: 'assistant', content: [part] } })

      if (!agentId) {
        save(savedReply(id, row, part, time.now(), answered, effort))
      }
    }

    if (thinking) {
      yield { kind: 'thinking' as const, index: 0, text: thinking }
      await keep(newUuid(), { type: 'thinking', thinking, signature: '' })
    }

    for (const text of pieces) {
      await (each && time.sleep(each))
      yield { kind: 'text' as const, index: 1, text }
    }

    if (pieces.length) {
      await keep(uuid, { type: 'text', text: pieces.join('') })
    }

    yield { kind: 'tool' as const, index: 2, id: 'toolu_1', name: 'Read' }
    yield { kind: 'input' as const, index: 2, json: '{}' }
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage }

    return { turnId: 'turn', index: 0, answer: pieces.join(''), toolUses: [], stopReason: 'end_turn' as const, usage }
  })

  // One request to the model. Its text comes in pieces, one every `each` ms, and each part is kept when it is whole.
  const reply = async ({ pieces = [], thinking = '', each = 0, id = newMessageId(), asked = OPUS, answered = asked, effort = 'high', agentId }: Reply) => {
    step = { pieces, thinking, each, id, uuid: newUuid(), asked, answered, effort, agentId }
    const { uuid } = step
    const stream = $.turn.step({ turnId: 'turn', index: 0, model: asked, effort, messageCount: 1, agentId })
    const chunks: { kind: string; text?: string }[] = []
    let read = await stream.next()

    while (!read.done) {
      chunks.push(read.value)
      read = await stream.next()
    }

    return { id, uuid, chunks, result: read.value }
  }

  return { time, contexts, reads, redraws: () => redraws, submit, start, prompt, take, reply }
}

const promptRow = (surface: Surface, uuid: string) => (surface === 'vscode' ? `u${uuid}` : uuid)
const replyRow = (surface: Surface, { id, uuid }: { id: string; uuid: string }) => ({ terminal: uuid, desktop: `${id}-t0`, vscode: `b${id}:1` })[surface]

test('clock gives a padded local date and time', () => {
  expect(clock(new Date(2026, 0, 2, 3, 4, 5).getTime())).toBe('2026-01-02 03:04:05')
})

test('the line names the model', () => {
  const names = {
    'claude-opus-5-6': 'Opus 5.6',
    'claude-haiku-4-5-20251001': 'Haiku 4.5',
    'claude-sonnet-4-20250514': 'Sonnet 4',
    'claude-opus-5-6[1m]': 'Opus 5.6',
    'us.anthropic.claude-opus-5-6-v1:0': 'Opus 5.6',
    'anthropic/claude-opus-5.6': 'Opus 5.6',
    'some-other-model': 'some-other-model',
  }

  expect(Object.keys(names).map(model => label({ ms: START, model }))).toEqual(Object.values(names).map(name => `${clock(START)} · ${name}`))
})

test('the line stands above the message', async ($, on) => {
  const uuid = await engine($, on).prompt('hello')
  const row = await mountRow($, 'terminal', 'UserMessage', uuid, 'hello')

  expect(await row.drawn()).toMatchObject({
    type: 'Box',
    props: { flexDirection: 'column' },
    children: [{ type: 'Text', props: { dimColor: true }, children: [clock(START)] }, { type: 'Text', children: [MESSAGE] }],
  })
  await row.unmount()
})

for (const isOld of [false, true]) {
  test(`the terminal draws a new message with its line${isOld ? ', also with an older Claude Code' : ''}`, async ($, on) => {
    const { time, prompt, take, reply } = engine($, on, { id: newUuid(), isOld })
    const unannounced = newUuid()

    expect(await lineAbove($, 'terminal', 'UserMessage', await prompt('hello'), 'hello')).toBe(clock(START))
    await take('From another session.', unannounced, START, newUuid())
    expect(await lineAbove($, 'terminal', 'UserMessage', unannounced, 'From another session.')).toBeUndefined()
    await time.advance(5_000)
    const { uuid } = await reply({ pieces: ['Hi ', 'you.'], asked: 'claude-fable-5-2', answered: OPUS, effort: 'low' })

    expect(await lineAbove($, 'terminal', 'AssistantMessage', uuid, 'Hi you.')).toBe(`${clock(START + 5_000)} · Opus 5.6 · low effort`)
  })
}

for (const surface of APPS) {
  test(`an app draws a prompt before Claude Code has it, and gets the line without asking (${surface})`, async ($, on) => {
    const { time, start, prompt } = engine($, on)

    for (const text of ['hello', '/review']) {
      const uuid = newUuid()
      const row = await mountRow($, surface, 'UserMessage', promptRow(surface, uuid), text)
      expect(await lineIn(row)).toBeUndefined()

      await prompt(text, uuid)

      expect(await lineIn(row)).toBe(clock(START))
      await row.unmount()
    }

    const late = newUuid()
    const row = await mountRow($, surface, 'UserMessage', promptRow(surface, late), 'Sent before.') // from a phone, for example
    await start('Sent before.', late, START - 2_000)
    await time.advance(1_500)
    expect(await lineIn(row)).toBe(clock(START - 2_000)) // the transcript knows better
    await row.unmount()
  })

  test(`prompts that waited together keep their own times (${surface})`, async ($, on) => {
    const { time, submit, start } = engine($, on)
    const [first, second, third] = [newUuid(), newUuid(), newUuid()]
    const rows: Awaited<ReturnType<typeof mountRow>>[] = []

    for (const uuid of [first, second, third]) {
      rows.push(await mountRow($, surface, 'UserMessage', promptRow(surface, uuid), 'A prompt.'))
      await time.advance(9_000)
    }

    await submit('Three prompts.')
    await start('Three prompts.', third, START - 1_000, [first, second]) // an app can draw a prompt late
    await time.advance(1_500)

    expect(await Promise.all(rows.map(lineIn))).toEqual([clock(START - 1_000), clock(START + 9_000), clock(START + 18_000)])
    await Promise.all(rows.map(row => row.unmount()))
  })
}

for (const thinking of ['To three.', '']) {
  test(`a reply in an app shows its newest time while it is written, and the model that answers${thinking ? '' : ' once a part of it is kept'}`, async ($, on) => {
    const { time, prompt, take, reply } = engine($, on)
    const id = newMessageId()
    await prompt('Count.')
    await time.advance(1_900)
    const done = reply({ id, thinking, pieces: ['One', ', two', ', three.'], each: 3_000, asked: 'claude-fable-5-2', answered: OPUS })
    await time.advance(6_000)
    expect(await lineAbove($, 'desktop', 'UserMessage', newUuid(), 'One')).toBeUndefined() // a prompt with the same words
    const row = await mountRow($, 'desktop', 'AssistantMessage', `${id}-t0`, 'One') // an app can be some words behind
    const lines = [await lineIn(row)]
    await time.advance(3_000)
    await done
    await take('And to four?', newUuid(), time.now(), newUuid())
    const next = reply({ pieces: ['Now to four.'], each: 200 }) // it begins before the first one is saved
    await time.advance(200)
    await next
    await row.redraw()
    lines.push(await lineIn(row))
    await row.unmount()

    expect(lines).toEqual([
      `${clock(START + 7_900)} · ${thinking ? 'Opus 5.6' : 'Fable 5.2'} · high effort`,
      `${clock(START + 10_900)} · Opus 5.6 · high effort`,
    ])
  })
}

test('a reply that an app drew half gets its last time and its model without being asked for again', async ($, on) => {
  const { time, reply } = engine($, on)
  const id = newMessageId()
  const done = reply({ id, pieces: ['One', ', two.'], each: 3_000, asked: 'claude-fable-5-2', answered: OPUS })
  await time.advance(3_500)
  const row = await mountRow($, 'desktop', 'AssistantMessage', `${id}-t0`, 'One')
  await time.advance(4_000)
  await done

  expect(await lineIn(row)).toBe(`${clock(START + 6_000)} · Opus 5.6 · high effort`)
  await row.unmount()
})

test('a reply that an app draws late does not take the line of the next one', async ($, on) => {
  const { time, reply } = engine($, on)
  const next = newMessageId()
  const line = (id: string) => lineAbove($, 'desktop', 'AssistantMessage', `${id}-t0`, 'Done.')
  const { id: late } = await reply({ pieces: ['Done.'] })
  const done = reply({ id: next, pieces: ['Done.', ' Really.'], each: 400 })
  await time.advance(400) // the first one is saved by now

  expect([await line(late), await line(next)]).toEqual([START, START + 400].map(ms => `${clock(ms)} · Opus 5.6 · high effort`))
  await time.advance(400)
  await done
})

for (const surface of ['terminal', ...APPS] as const) {
  test(`prompts that wait for Claude show no time but the one they were sent at (${surface})`, async ($, on) => {
    const { time, submit, start, prompt, take } = engine($, on)
    const isApp = surface !== 'terminal'
    // Claude takes the first two in the middle of its turn, and the last one starts a turn of its own. The apps draw a prompt
    // under its own id from the start. The terminal draws it under others, and gives it its last one when Claude takes it.
    const prompts = [
      { text: 'Go on.', sentAt: START + 5_000, isTurn: false },
      { text: 'Go on.', sentAt: START + 6_000, isTurn: false },
      { text: 'Then stop.', sentAt: START + 6_000, isTurn: true },
    ].map(prompt => {
      const ownId = newUuid()

      return { ...prompt, ownId, uuid: isApp && prompt.isTurn ? ownId : newUuid() }
    })
    // Draws the prompts, and says what they show now and some time later, when nobody has asked again.
    const look = async (ids: string[], after = 0) => {
      const rows = await Promise.all(ids.map((id, i) => mountRow($, surface, 'UserMessage', promptRow(surface, id), prompts[i]!.text)))
      const first = await Promise.all(rows.map(lineIn))
      await time.advance(after)
      const last = await Promise.all(rows.map(lineIn))
      await Promise.all(rows.map(row => row.unmount()))

      return { first, last }
    }
    const times = prompts.map(({ sentAt }) => clock(sentAt))
    const none = [undefined, undefined, undefined]

    await prompt('Start.')
    await submit('No.') // another hook refused it: its time is nobody else's

    for (const { text, sentAt } of prompts) {
      await time.set(sentAt)

      if (!isApp) {
        await submit(text, { turnId: 'running' }) // an app tells about it only when Claude takes it
      }
    }

    const ownIds = prompts.map(({ ownId }) => ownId)
    expect(await look(ownIds, 90_000)).toEqual({ first: none, last: none })
    expect(await look(ownIds)).toEqual({ first: none, last: none })

    for (const [i, { text, sentAt, isTurn, ownId, uuid }] of prompts.entries()) {
      const taken = prompts.slice(0, i + 1).map(prompt => (isApp ? prompt.ownId : prompt.uuid))

      if (isApp) {
        await submit(text, isTurn ? {} : { turnId: 'running' })
      }

      await (isTurn ? start(text, uuid, sentAt) : take(text, uuid, sentAt, ownId))
      const { first, last } = await look(taken, 1_500)
      expect(first).toEqual(taken.map((_, k) => (k < i || (isApp && isTurn) ? times[k] : undefined)))
      expect(last).toEqual(times.slice(0, i + 1))
    }
  })

  for (const isSaved of [true, false]) {
    test(`a message from before never takes the time of a new one with the same words (${surface}, ${isSaved ? 'saved' : 'not found'})`, async ($, on) => {
      const oldPrompt = newUuid()
      const [oldReply, unseenReply] = [1, 2].map(() => ({ id: newMessageId(), uuid: newUuid() }))
      const text = [oldReply!, unseenReply!].map(({ id, uuid }) => savedReply(id, uuid, { type: 'text', text: 'Done.' }, START - 8_000)).join('')
      const { time, prompt, reply } = engine($, on, { id: newUuid(), text: savedPrompt(oldPrompt, 'continue', START - 9_000) + text, isOld: !isSaved })
      const lines = new Set<string | undefined>()
      const look = async (replyIds = oldReply!) => {
        lines.add(await lineAbove($, surface, 'UserMessage', promptRow(surface, oldPrompt), 'continue'))
        lines.add(await lineAbove($, surface, 'AssistantMessage', replyRow(surface, replyIds), 'Done.'))
      }

      await look()
      await prompt('continue')
      await look()
      void reply({ pieces: ['Done.', ' All of it.'], each: 1_000 })

      for (let i = 0; i < 4; i++) {
        await time.advance(1_000)
        await look(unseenReply) // drawn for the first time while Claude writes
        await look()
      }

      expect([...lines]).toEqual(isSaved ? [clock(START - 9_000), `${clock(START - 8_000)} · Opus 5.6 · high effort`] : [undefined])
    })
  }
}

test('what a subagent writes gets no line, and is not the last reply', async ($, on) => {
  const { time, contexts, prompt, reply, submit } = engine($, on)
  const id = newMessageId()
  const line = (rowId: string, text: string) => lineAbove($, 'vscode', 'AssistantMessage', `b${rowId}:1`, text)
  const before = await mountRow($, 'vscode', 'AssistantMessage', `b${newMessageId()}:1`, 'Done.')
  await prompt('Do it.')
  await time.advance(1_000)
  void reply({ id, pieces: ['Done.', ' All of it.', ' Bye.'], each: 1_000 })
  await time.advance(2_000)

  // Words like those of the reply, before and after an app draws it.
  await before.redraw()
  expect(await lineIn(before)).toBeUndefined()
  await before.unmount()
  expect(await line(newMessageId(), ' All of it.')).toBeUndefined()
  expect(await line(newMessageId(), 'Done. And more.')).toBeUndefined()
  expect(await line(id, 'Done. All of it.')).toBeDefined()
  expect(await line(newMessageId(), 'Done.')).toBeUndefined()

  await time.advance(1_000)
  await reply({ pieces: ['Checked.'] }) // no app draws it while it is written: another tab is in front
  await time.advance(59_000)
  expect(await line(newMessageId(), 'Checked.')).toBeUndefined()
  const { id: agentRow } = await reply({ pieces: ['I am done.'], agentId: 'sub-1' })
  expect(await line(agentRow, 'I am done.')).toBeUndefined()

  await submit('Who was it?')
  expect(contexts.at(-1)).toBe(`This message was received at ${clock(START + 63_000)}. Your last reply ended at ${clock(START + 4_000)}.`)
})

test('saved messages get their line, whatever the surface puts around their id', async ($, on) => {
  const [old, picture, queued, middle, joined] = [newUuid(), newUuid(), newUuid(), newUuid(), newUuid()]
  const [reply, summary, whole] = [newUuid(), newUuid(), newUuid()]
  const [id, summaryId, errorId] = [newMessageId(), newMessageId(), newMessageId()]
  const toolCall = { type: 'tool_use', name: 'AddComment', input: { body: [{ type: 'text', text: 'Done.' }] } }
  const { time, prompt } = engine($, on, {
    id: newUuid(),
    text:
      saved({ type: 'user', uuid: old, sentAtMs: START - 9_000, message: { content: 'old prompt' } }, START - 8_000) +
      savedReply(summaryId, newUuid(), { type: 'thinking', thinking: 'I compared them.' }, START - 7_800) +
      savedReply(summaryId, newUuid(), toolCall, START - 7_700) +
      savedReply(id, summary, { type: 'thinking', thinking: 'I tried it.' }, START - 7_000) +
      savedReply(id, reply, { type: 'text', text: 'Old reply.' }, START - 6_000) +
      savedReply(id, newUuid(), toolCall, START - 5_000) +
      saved({ type: 'attachment', uuid: newUuid(), attachment: { type: 'queued_command', source_uuid: queued, prompt: 'typed meanwhile' } }, START - 4_000) +
      savedPrompt(picture, [{ type: 'image' }], START - 3_000) +
      saved({ type: 'user', uuid: joined, sentAtMs: START - 2_500, mergedSendUuids: [newUuid(), middle], message: { content: 'one\ntwo\nthree' } }, START - 2_100) +
      savedReply(errorId, newUuid(), { type: 'text', text: 'API Error' }, START - 2_000, '<synthetic>') +
      saved({ type: 'assistant', uuid: whole, message: { model: OPUS, content: [{ type: 'thinking' }, { type: 'text' }] } }, START - 1_000),
  })
  const by = ' · Opus 5.6 · high effort'
  const rows = [
    ['terminal', 'UserMessage', old, false, clock(START - 9_000)], // when it was sent, not when it was saved
    ['terminal', 'UserMessage', `${old.slice(0, 24)}000000000000`, false, clock(START - 9_000)], // after an image
    ['vscode', 'UserMessage', `u${old}`, false, clock(START - 9_000)],
    ['desktop', 'UserMessage', queued, false, clock(START - 4_000)],
    ['desktop', 'UserMessage', picture, false, clock(START - 3_000)],
    ['desktop', 'UserMessage', joined, false, clock(START - 2_500)],
    ['desktop', 'UserMessage', middle, false, undefined], // nobody knows any more when it was sent
    ['terminal', 'AssistantMessage', reply, false, clock(START - 6_000) + by],
    ['desktop', 'AssistantMessage', `${id}-t0`, false, clock(START - 6_000) + by],
    ['vscode', 'AssistantMessage', `b${id}:1`, false, clock(START - 6_000) + by],
    ['vscode', 'AssistantMessage', `b${id}:0`, true, clock(START - 7_000) + by],
    ['terminal', 'AssistantMessage', summary, true, clock(START - 7_000) + by],
    ['vscode', 'AssistantMessage', `b${summaryId}:0`, true, clock(START - 7_800) + by],
    ['desktop', 'AssistantMessage', `${errorId}-t0`, false, clock(START - 2_000)], // no model wrote it
    ['terminal', 'AssistantMessage', whole, false, `${clock(START - 1_000)} · Opus 5.6`], // not in pieces, and no effort level
  ] as const

  for (const [surface, component, row, isSummary, line] of rows) {
    expect(await lineAbove($, surface, component, row, 'A message.', { isSummary })).toBe(line)
  }

  await prompt('hello') // so the end of the transcript is read again
  await time.advance(1_500)
  expect(await lineAbove($, 'desktop', 'UserMessage', middle, 'A message.')).toBeUndefined()
})

test('a transcript is read in parts, and then only its end', async ($, on) => {
  const [first, last, later] = [newUuid(), newUuid(), newUuid()]
  const chat = { id: newUuid(), text: savedPrompt(first, 'First.', START - 3_000) + filler(9 * MIB) + savedPrompt(last, 'Last.', START - 2_000) }
  const { reads } = engine($, on, chat)
  const lines = (...rows: string[]) => Promise.all(rows.map(id => lineAbove($, 'terminal', 'UserMessage', id, 'A prompt.')))
  const readSince = () => reads.splice(0).reduce((sum, length) => sum + length, 0)

  expect(await lines(first, last)).toEqual([clock(START - 3_000), clock(START - 2_000)])
  expect(Math.max(...reads)).toBeLessThanOrEqual(4 * MIB) // no read gives more
  expect(readSince()).toBeLessThan(14 * MIB) // rows drawn together share one look

  const row = savedPrompt(later, [{ type: 'image', data: 'x'.repeat(3 * MIB) }], START - 1_000)
  chat.text += row.slice(0, 2 * MIB) // it is still being saved
  expect(await lines(later)).toEqual([undefined])
  chat.text += row.slice(2 * MIB)
  expect(await lines(later)).toEqual([clock(START - 1_000)])
  expect(readSince()).toBeLessThan(9 * MIB)
  expect(await lines(newUuid())).toEqual([undefined])
  expect(readSince()).toBe(0) // the file is as it was
})

test('another conversation is read from its start, and a file that lost some rows is read again', async ($, on) => {
  const [first, second, third, fourth] = [newUuid(), newUuid(), newUuid(), newUuid()]
  const chat = { id: newUuid(), text: savedPrompt(first, 'First.') + filler(3 * MIB) }
  engine($, on, chat)
  const hasLine = async (row: string) => (await lineAbove($, 'terminal', 'UserMessage', row, 'A prompt.')) !== undefined

  expect(await hasLine(first)).toBe(true)
  Object.assign(chat, { id: newUuid(), text: savedPrompt(second, 'Second.') + filler(3 * MIB) })
  expect(await hasLine(second)).toBe(true)
  chat.text = savedPrompt(third, 'Third.') // shorter than before
  expect(await hasLine(third)).toBe(true)
  chat.text = savedPrompt(fourth, 'A fourth prompt, so the file is longer than before.')
  expect(await hasLine(fourth)).toBe(true)
})

test('lines the mod does not know cost nothing but themselves', async ($, on) => {
  const [row, timeless] = [newUuid(), newUuid()]
  engine($, on, { id: newUuid(), text: `{"type":"user" broken\n${JSON.stringify({ type: 'user', uuid: timeless, message: { content: 'No time saved.' } })}\nnull\n\n${savedPrompt(row, 'Fine.')}` })

  expect(await lineAbove($, 'terminal', 'UserMessage', row, 'Fine.')).toBeDefined()
  expect(await lineAbove($, 'terminal', 'UserMessage', timeless, 'No time saved.')).toBeUndefined()
})

test('nothing is drawn again without a reason', async ($, on) => {
  const [id, uuid] = [newMessageId(), newUuid()]
  const text = ['Let me ask.', 'It says yes.'].map((text, i) => savedReply(id, newUuid(), { type: 'text', text }, START - 9_000 + i * 5_000)).join('')
  const { time, prompt, redraws } = engine($, on, { id: newUuid(), text })
  await prompt('hello', uuid)
  const rows = [
    await mountRow($, 'desktop', 'UserMessage', uuid, 'hello'),
    await mountRow($, 'desktop', 'AssistantMessage', `${id}-t1`, 'It says yes.'),
    await mountRow($, 'desktop', 'UserMessage', newUuid(), 'Never saved.'), // each time it is drawn, it is looked for again
  ]
  const look = async () => {
    await time.advance(1_000)
    await Promise.all(rows.map(lineIn))
  }
  await look()
  expect(redraws()).toBe(0)

  // This row is gone before its line is known.
  const gone = newUuid()
  await lineAbove($, 'desktop', 'UserMessage', gone, 'Bye.')
  await prompt('Bye.', gone)

  for (let i = 0; i < 9; i++) {
    await prompt('Go on.') // so there is something new to read
    await look()
  }

  expect(redraws()).toBe(1)
  await Promise.all(rows.map(row => row.unmount()))
})

test('a slow disk holds nothing longer than a second, and what it finds is shown later', async ($, on) => {
  const [old, oldReply] = [newUuid(), newMessageId()]
  const text = savedPrompt(old, 'Old.', START - 9_000) + savedReply(oldReply, newUuid(), { type: 'text', text: 'Hi.' }, START - 8_000)
  const { time, contexts, prompt, reply } = engine($, on, { id: newUuid(), text, delay: 3_000 })
  const [sent, drawn] = [prompt('hello'), mountRow($, 'terminal', 'UserMessage', old, 'Old.')]
  await time.advance(1_000)
  const [uuid, row] = await Promise.all([sent, drawn])

  expect(contexts).toEqual([`This message was received at ${clock(START)}.`])
  expect(await lineAbove($, 'terminal', 'UserMessage', uuid, 'hello')).toBe(clock(START)) // when it was sent, not when it was let go
  void reply({ pieces: ['Hi.', ' You?'], each: 500 })
  await time.advance(500)
  expect(await lineIn(row)).toBeUndefined()
  expect(await lineAbove($, 'desktop', 'AssistantMessage', `${oldReply}-t0`, 'Hi.')).toBeUndefined() // nobody knows yet that it is old
  await time.advance(1_500)
  expect(await lineIn(row)).toBe(clock(START - 9_000))
  await row.unmount()
  await reply({ pieces: ['Hi.'] }) // the clock stands still: a reply waits for nothing
})

test('Claude is told when the message was received and when its last reply ended', async ($, on) => {
  const chat = { id: newUuid(), text: saved({ type: 'assistant', uuid: newUuid(), message: { model: OPUS, content: [{ type: 'text' }] } }, START - 9_000) }
  const { time, contexts, reply, submit } = engine($, on, chat)

  await submit('run the tests')
  await time.advance(60_000)
  await reply({ pieces: ['They pass.'] })
  chat.text += savedPrompt(newUuid(), 'run the tests') // the prompt is saved, that reply is not
  await submit('how long did that take?', { context: ['from another hook'] })
  await time.advance(10_000)
  await reply({}) // stopped before it said anything
  await reply({ pieces: ['API Error'], answered: '<synthetic>' }) // Claude Code wrote it
  await submit('and this?', { turnId: 'still-running' })
  await submit('and that?')

  expect(contexts).toEqual([
    `This message was received at ${clock(START)}. Your last reply ended at ${clock(START - 9_000)}.`,
    'from another hook',
    `This message was received at ${clock(START + 60_000)}. Your last reply ended at ${clock(START + 60_000)}.`,
    `This message was received at ${clock(START + 70_000)}.`,
    `This message was received at ${clock(START + 70_000)}. Your last reply ended at ${clock(START + 60_000)}.`,
  ])
})

test('Claude is told nothing about a reply from a transcript that was read only half, until all of it is read', async ($, on) => {
  const text = savedReply(newMessageId(), newUuid(), { type: 'text', text: 'An old reply.' }) + filler(5 * MIB)
  const chat = { id: newUuid(), text, isCut: true }
  const { contexts, submit } = engine($, on, chat)

  await submit('hello')
  chat.isCut = false // the disk is back
  await submit('and now?')

  expect(contexts.map(text => text.includes('Your last reply'))).toEqual([false, true])
})

for (const isOld of [false, true]) {
  test(`after /clear Claude is not told about the reply before it${isOld ? ', also with an older Claude Code' : ''}`, async ($, on) => {
    const chat: Chat = { id: newUuid(), isOld }
    const { contexts, reply, submit } = engine($, on, chat)

    await submit('Say bye.')
    await reply({ pieces: ['Bye.'] })
    await submit('Bye!')
    Object.assign(chat, { id: newUuid(), text: undefined }) // no file yet
    await submit('A new conversation.')

    expect(contexts.map(text => text.includes('Your last reply'))).toEqual([false, true, false])
  })
}

for (const calls of [Infinity, 2, 0]) {
  test(`a prompt, a reply and what is kept of them pass through untouched${calls < Infinity ? `, also when the clock works only ${calls} times` : ''}`, async ($, on) => {
    let left = calls
    on('clock.now', {}, (_, e, next) => {
      if (left-- <= 0) {
        throw new Error('no clock')
      }

      return next(e)
    })

    const { contexts, submit, reply } = engine($, on)
    const session = mock.session(on)
    expect(await submit('hello')).toEqual({ text: 'hello' })
    expect(contexts.length).toBe(calls ? 1 : 0)

    for (const agentId of [undefined, 'sub-1']) {
      const { chunks, result } = await reply({ thinking: 'Hmm.', pieces: ['a', '', 'b'], agentId })
      const kept = session.appended().filter(row => row.agentId === agentId)

      expect(chunks.map(({ kind, text }) => text ?? kind)).toEqual(['Hmm.', 'a', '', 'b', 'tool', 'input', 'stop'])
      expect(result.answer).toBe('ab')
      expect(kept.map(row => row.message.content)).toEqual([[{ type: 'thinking', thinking: 'Hmm.', signature: '' }], [{ type: 'text', text: 'ab' }]])
    }
  })
}
