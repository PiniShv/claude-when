import type { EngineInterface, Register } from 'claude-code'

// One line above each message: when it was sent or finished, and for a reply, which model wrote it.
//
// Messages are known by their ids. `session.append` tells about each new one before the terminal draws it. The transcript,
// the file in which Claude Code saves the session, knows the rest: older messages, the ids by which the apps draw replies,
// and when a prompt was sent that had to wait for Claude. Only a reply that an app draws while Claude writes it is known by
// its words: see `isWriting`. Any other message gets no line: better none than a wrong one.
// shortcut: the transcript's format belongs to Claude Code. If it changes, only messages seen as they came in keep their line.

type Stamp = { ms: number; model?: string; effort?: string | number }

// What is used of a row in the transcript. The parts of a reply, such as its text and a tool call, are rows of their own, or
// one row when the reply came whole.
type Row = {
  uuid?: string
  timestamp?: string
  sentAtMs?: number
  mergedSendUuids?: string[] // prompts that waited together are one row: the last one's `uuid`, the first one's `sentAtMs`
  effort?: string | number
  message?: { id?: string; model?: string; content: readonly { type: string }[] } // a reply has a model and a list of parts
  attachment?: { source_uuid?: string } // a prompt that waited for Claude: the id by which an app drew it
}

const PIECE = 1024 * 1024 // the transcript can have hundreds of MiB, and $.fs.read gives 4 at most

const stamps = new Map<string, Stamp>() // by `key`
const drawn = new Map<string, { line: string; at: number }>() // what each row on screen says, and since when it is there
let sentAt = 0 // when the prompt that is kept next came in, or 0 if Claude was working then
let chat = { id: '', size: 0, repliedAt: 0 } // this conversation: how much of its transcript is read, and its last reply
let reading: Promise<boolean> | undefined

// The reply in progress, or the last one: since when it is written, its words, and whether an app has drawn it.
let writing: Stamp & { from: number; text: string; isDrawn?: boolean } = { ms: 0, from: 0, text: '' }

const two = (n: number) => String(n).padStart(2, '0')

export const clock = (ms: number) => {
  const d = new Date(ms)

  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

// "claude-opus-5-6" reads "Opus 5.6"; an id of another shape is shown as it is.
export const label = ({ ms, model = '', effort }: Stamp) => {
  const [, family, major, minor] = /claude-([a-z]+)-(\d+)(?:[-.](\d{1,2}))?(?!\d)/.exec(model) ?? []
  const name = family ? `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ''}` : model

  return [clock(ms), name, effort && `${effort} effort`].filter(Boolean).join(' · ')
}

// A row is asked for by the uuid of its message or, for a reply in an app, by the API's id, with something around it.
// The terminal also changes the last part of a uuid, on every row after a message of several parts, such as text and an
// image. The parts of a reply share the API's id, so the kind of part is in the key too.
const key = (id: string, kind = 'text') => `${/msg_\w+|[\da-f]{8}(-[\da-f]{4}){3}/.exec(id)?.[0] ?? id} ${kind}`

// What a row tells, under each id its message can be drawn with.
const stampsOf = ({ uuid, timestamp = '', sentAtMs, mergedSendUuids, effort, message, attachment }: Row): [string, Stamp][] => {
  const taken = Date.parse(timestamp)
  const ms = sentAtMs ?? taken
  const model = message?.model
  // "<synthetic>" is a message Claude Code wrote itself, such as an API error: no model to name.
  const stamp = model && !model.startsWith('<') ? { ms, model, effort } : { ms }
  const kinds = (model && message?.content.map(part => part.type)) || ['text']
  const ids = [uuid, message?.id, attachment?.source_uuid].filter(id => id !== undefined)
  const keys = ids.flatMap(id => kinds.map(kind => key(id, kind)))

  // Of prompts that waited together, the row has only the first one's time. An app drew the others when they were sent, and
  // `session.append` has told about the last one already. One that is first drawn later, after a restart, has no time.
  const found = keys.map((id): [string, Stamp] => [id, (mergedSendUuids && stamps.get(id)) ?? stamp])
  const joined = mergedSendUuids?.flatMap((id, i): [string, Stamp][] => {
    const at = i ? drawn.get(key(id))?.at : ms

    return at && at <= taken ? [[key(id), { ms: at }]] : []
  }) ?? []

  return ms ? [...found, ...joined] : []
}

// Keeps what was found, and has a row drawn again when its line changes.
const learn = ($: EngineInterface, found: [string, Stamp][]) => {
  // Two texts of one message share a key: the last one counts.
  for (const [id, stamp] of new Map(found)) {
    const row = drawn.get(id)
    stamps.set(id, stamp)

    if (stamp.model) {
      chat.repliedAt = Math.max(chat.repliedAt, stamp.ms)
    }

    if (row && row.line !== label(stamp)) {
      row.line = label(stamp) // it is asked for once: the row can have left the screen
      $.ui.invalidate('ui.render')
    }
  }
}

// Reads what the transcript gained since the last look. Nothing is learned from a read that fails on the way.
const read = async ($: EngineInterface) => {
  const id = await $.session.id()

  if (id !== chat.id) {
    chat = { id, size: 0, repliedAt: 0 } // after /clear or /resume
  }

  const { transcriptPath } = await $.session.info() // from Claude Code 2.1.334 on
  const { size } = await $.fs.stat(transcriptPath) // fails while a new conversation has no file yet

  if (size === chat.size) {
    return true // nothing new
  }

  const found: [string, Stamp][] = []
  let cut = '' // the start of a line that goes on in the next piece

  // Claude Code can take rows out of the file, so what is new may begin before the end of the last look.
  for (let at = Math.max(0, Math.min(size, chat.size) - PIECE); at < size; at += PIECE) {
    const lines = (cut + (await $.fs.read(transcriptPath, { offset: at, length: PIECE }))).split('\n')
    cut = lines.pop()!

    for (const line of lines) {
      try {
        found.push(...stampsOf(JSON.parse(line)))
      } catch {
        // a line without its start, or a row this version does not know
      }
    }
  }

  chat.size = size - cut.length // a last line without its end is still being saved
  learn($, found)

  return true
}

// Says whether the transcript is read to its end. Rows drawn together share one look.
const refresh = ($: EngineInterface) =>
  (reading ??= Promise.race([
    read($).finally(() => {
      reading = undefined
    }),
    $.clock.sleep(1000).then(() => false), // a slow disk must not hold a prompt or a message; what it gives later is drawn later
  ]).catch(() => false))

// An app draws a reply while Claude writes it, by an id that no event tells. It is the first unknown one that appears in that
// time with the words the reply begins with.
// shortcut: VS Code draws what a subagent writes by such ids too. If that begins with the same words in the same moment, it can
// get the line instead.
const isWriting = (id: string, text: string, at: number) =>
  id.startsWith('msg_') &&
  !stamps.has(id) &&
  !writing.isDrawn &&
  at >= writing.from &&
  at < writing.ms + 1000 &&
  writing.text.startsWith(text)

export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    const ms = await $.clock.now()
    let note = `This message was received at ${clock(ms)}.`
    sentAt = e.turnId ? 0 : ms

    // Claude learns when each message came in and when its last reply ended, so it can tell how long something took.
    // While a turn runs, its reply has no end yet, and the message waits for it.
    // shortcut: after a rewind, this can be a reply that was taken back. If that matters, ask `$.session.messages`.
    if (!e.turnId) {
      await refresh($) // the last reply can be from before this session
      note += chat.repliedAt ? ` Your last reply ended at ${clock(chat.repliedAt)}.` : ''
    }

    return next({ ...e, context: [...(e.context ?? []), note] })
  })

  on('session.append', { door: ['prompt', 'command', 'response', 'delivery'] }, async ($, e, next) => {
    if (e.agentId) {
      return next(e) // what a subagent reads and writes is not in this chat
    }

    // A prompt that waited for Claude is told about late. An app has drawn it since it was sent. In the terminal, only the
    // transcript knows its time, and `sentAt` is 0.
    const ms = e.door === 'response' ? await $.clock.now() : (drawn.get(key(e.uuid))?.at ?? sentAt)
    const model = e.origin.kind === 'model' ? e.origin.model : undefined
    const found = stampsOf({ uuid: e.uuid, sentAtMs: ms, effort: writing.effort, message: { model, content: e.message.content } })
    writing.model = found[0]?.[1].model ?? writing.model // the first part of a reply tells which model really answers
    learn($, found)
    sentAt = 0
    void $.clock.sleep(1000).then(() => refresh($), () => {}) // it is in the transcript by then

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) {
      return yield* next(e)
    }

    const from = await $.clock.now()
    const reply = (writing = { ms: from, from, text: '', model: e.model, effort: e.effort })

    for await (const chunk of next(e)) {
      yield chunk // first, so nothing here can hold it

      if (chunk.kind === 'text') {
        reply.ms = await $.clock.now()
        reply.text += chunk.text
      }
    }
  })

  on('ui.render', { component: ['UserMessage', 'AssistantMessage'] }, async ($, e, next) => {
    const id = key(e.requestId, e.component === 'AssistantMessage' && e.props.isSummary ? 'thinking' : 'text')
    const at = drawn.get(id)?.at ?? (await $.clock.now())

    if (!stamps.has(id) && (await refresh($)) && isWriting(id, e.props.text, at)) {
      writing.isDrawn = true
      stamps.set(id, writing) // the reply itself, so its time goes on with every piece
    }

    const stamp = stamps.get(id)
    const line = stamp ? label(stamp) : ''
    drawn.set(id, { line, at })

    if (!line) {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        <Text dimColor>{line}</Text>
        {await next(e)}
      </Box>
    )
  })
}
