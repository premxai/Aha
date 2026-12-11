/**
 * The model call. Lives on the server (Vercel's `api/` directory) so the AI Gateway key is
 * never in the browser: the client only ever talks to this route.
 *
 * Streams NDJSON, one line per event: {"type":"meta",...} then {"type":"step",...} as each
 * step completes, so the lesson draws itself in the browser as the model writes it.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createGateway, Output, streamText } from 'ai'
import { ModelLesson } from '../src/shared/model'
import { LESSON_PROMPT } from '../src/shared/prompt'

export const config = { maxDuration: 60 }

const MAX_BODY = 6_000_000 // ~6 MB of JSON: two JPEGs and a question

interface Body {
  question?: unknown
  crop?: unknown
  screen?: unknown
  cropSize?: unknown
  screenSize?: unknown
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const dataUrl = (v: unknown): string | null =>
  typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : null

const sizeOf = (v: unknown): { width: number; height: number } | null => {
  const o = v as { width?: unknown; height?: unknown } | null
  return o && typeof o.width === 'number' && typeof o.height === 'number' ? { width: o.width, height: o.height } : null
}

/** Steps that are complete in a partial streamed object (see visual-tutor's completeSteps). */
function readySteps(partial: unknown, emitted: number, final: boolean): unknown[] {
  const steps = (partial as { steps?: unknown } | null)?.steps
  if (!Array.isArray(steps)) return []
  const ready = final ? steps.length : steps.length - 1
  return ready > emitted ? steps.slice(emitted, ready) : []
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'POST only' }))
    return
  }
  if (!process.env.AI_GATEWAY_API_KEY) {
    res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'AI_GATEWAY_API_KEY is not set' }))
    return
  }

  let body: Body
  try {
    body = JSON.parse(await readBody(req)) as Body
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'bad body' }))
    return
  }

  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 600) : ''
  const crop = dataUrl(body.crop)
  const screen = dataUrl(body.screen)
  const cropSize = sizeOf(body.cropSize)
  if (!crop || !cropSize) {
    res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'an image is required' }))
    return
  }

  const gateway = createGateway({ apiKey: process.env.AI_GATEWAY_API_KEY })
  const model = process.env.AI_MODEL || 'anthropic/claude-sonnet-4.5'

  const sizes = [
    `Image 1: the selection, ${cropSize.width}x${cropSize.height} pixels (mark coordinates are in these pixels).`,
    screen && body.screenSize ? `Image 2: the whole screen, ${JSON.stringify(body.screenSize)}.` : ''
  ]
    .filter(Boolean)
    .join(' ')

  const result = streamText({
    model: gateway(model),
    system: LESSON_PROMPT,
    temperature: 0.4,
    maxOutputTokens: 3000,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', image: crop },
          { type: 'image', image: screen ?? crop },
          { type: 'text', text: `${sizes}\n\nThe student asked: ${question || 'What is this? Explain it to me.'}` }
        ]
      }
    ],
    output: Output.object({ schema: ModelLesson })
  })

  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    'x-accel-buffering': 'no'
  })
  const send = (event: unknown): void => {
    res.write(`${JSON.stringify(event)}\n`)
  }

  let emitted = 0
  let sentMeta = false
  try {
    for await (const partial of result.partialOutputStream) {
      const p = partial as { title?: unknown; mode?: unknown; think?: unknown; steps?: unknown } | null
      if (!sentMeta && p && (p.title !== undefined || p.mode !== undefined || Array.isArray(p.steps))) {
        sentMeta = true
        send({ type: 'meta', title: p.title, mode: p.mode, think: p.think })
      }
      for (const step of readySteps(p, emitted, false)) {
        emitted++
        send({ type: 'step', step })
      }
    }
    for (const step of readySteps(await result.output, emitted, true)) {
      emitted++
      send({ type: 'step', step })
    }
    send({ type: 'done', steps: emitted, usage: await result.usage })
  } catch (err) {
    send({ type: 'error', message: err instanceof Error ? err.message.slice(0, 300) : 'model failed' })
  } finally {
    res.end()
  }
}
