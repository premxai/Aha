# Visual Tutor — point at anything on your screen, watch it teach

You're stuck *inside* an app: a stack trace, a spreadsheet cell shouting `#DIV/0!`, a chart you can't read, a word in a PDF. Opening a new tab to look it up means describing the thing you're looking at — and half the answer is the thing itself.

Visual Tutor takes the part of your screen you box, decides what a good teacher would put in front of you, and draws the lesson **over your own window** or on a **whiteboard** beside it, one step at a time, out loud.

- **No install.** It runs in the browser on any laptop. `getDisplayMedia` is the whole trick.
- **Two visuals, chosen by the model** — an on-screen walkthrough (rings, underlines, numbered pins) or a whiteboard (KaTeX math and drawn shapes). Two that work beats seven that don't.
- **Every step is validated.** The model fills a lenient object; the app re-checks it against a zod schema, clamps coordinates to the image, validates every LaTeX line with KaTeX, and drops anything it can't draw. The page never renders model text as HTML.

## Live

- **Static demo (GitHub Pages):** https://premxai.github.io/visual-tutor-web/ — gallery, capture, box, whiteboard and annotate lessons all work; the "Teach me" call needs the serverless function below (Pages is static), so on Pages it falls back to an example lesson.
- **Full app (Vercel):** follow *Deploying* below; one `vercel --prod` after the two env vars are in place gives the same app with live model calls, auth and the shared gallery.

## Run it locally

```bash
git clone https://github.com/premxai/visual-tutor-web
cd visual-tutor-web
npm install
cp .env.example .env    # fill it in, or leave it empty for demo mode
npm run dev             # http://localhost:5173 — the dev server also serves api/lesson.ts
```

With no env vars the app runs in **demo mode**: the gallery shows bundled examples, lessons you save stay in `localStorage`, and asking for a new lesson shows the API error plus a *Watch an example* link. That is deliberate — a clone should always do something.

### Environment variables

| Variable | Where | What it is |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | browser | Supabase project URL. Safe to expose. |
| `VITE_SUPABASE_ANON_KEY` | browser | Supabase anon key. Safe to expose — RLS is what protects the data. |
| `AI_GATEWAY_API_KEY` | **server only** | Vercel AI Gateway key. Never exposed to the browser: the model is called from `api/lesson.ts`, and the client only talks to that route. |
| `AI_MODEL` | server only | Optional. Any AI Gateway vision model id. Defaults to `anthropic/claude-sonnet-4.5`. |

A key in client JavaScript is a public key. That is why `api/lesson.ts` exists and why nothing under `src/` reads `AI_GATEWAY_API_KEY`.

## Supabase setup

1. Create a project at [supabase.com](https://supabase.com).
2. Paste [`supabase/schema.sql`](supabase/schema.sql) into the SQL editor and run it. It creates:
   - `public.lessons` — `id, user_id, title, question, mode, steps jsonb, image_url, thumb_url, is_public, created_at`
   - RLS: anyone reads `is_public` lessons; a signed-in user reads, inserts, updates and deletes only their own
   - a public `lessons` storage bucket, writable only inside `<auth.uid()>/…`
3. Authentication → Providers → Email: turn email/password on. For instant sign-ups without email confirmation, turn *Confirm email* off; the app also offers a magic link.
4. Copy the project URL and anon key into `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`.

The gallery reads public lessons, so an anonymous visitor sees real examples before they capture anything. Signed-in users get *My lessons*; saving writes the row and uploads the selection plus a thumbnail to storage.

## Deploying

```bash
npm i -g vercel
vercel login
vercel link                       # create a new project from this directory
vercel env add VITE_SUPABASE_URL production
vercel env add VITE_SUPABASE_ANON_KEY production
vercel env add AI_GATEWAY_API_KEY production
vercel env add AI_MODEL production        # optional
vercel --prod
```

`vercel.json` sets `api/lesson.ts` to a 60-second Node function and builds the site from `dist`. Set the same three env vars for *Preview* if you want previews to work too.

Static-only deploy (no model call, demo mode) — what GitHub Pages is running:

```bash
npm run deploy:pages     # builds with the repo sub-path and pushes dist/ to gh-pages
```

## How it works

```mermaid
flowchart LR
  A[getDisplayMedia] --> B[one frame to canvas]
  B --> C[drag a box]
  C --> D[crop at full resolution]
  D --> E[/api/lesson/]
  E --> F[AI Gateway: streamText + Output.object]
  F --> G[NDJSON: meta, step, step…]
  G --> H[zod-validate each step]
  H --> I{model picked a mode}
  I -->|annotate| J[marks over the captured frame]
  I -->|whiteboard| K[KaTeX + drawn shapes]
  J --> L[Supabase: lessons row + storage thumbnail]
  K --> L
```

- `src/shared/prompt.ts` — the teaching prompt (ported nearly verbatim from the desktop [visual-tutor](https://github.com/premxai/visual-tutor) engine, trimmed to the two modes). The model fills `think` first — what a teacher would show and why — then picks the mode.
- `src/shared/lesson.ts` — the strict lesson schema and the validator that every step goes through in the browser.
- `src/shared/board.ts` — whiteboard layout (lines placed automatically, a box that misses everything wraps the last line).
- `src/shared/selection.ts` — selection geometry, ported from the engine.
- `api/lesson.ts` — the serverless model call. Streams NDJSON: `meta` as soon as the title and mode are known, then each step the moment it is complete, so the lesson draws itself while the model is still writing.
- `src/components/` — capture studio, on-screen marks, whiteboard, player, gallery, auth.

Safety: no `eval`; no `dangerouslySetInnerHTML`; KaTeX renders with `throwOnError`, `trust: false` and expand limits; every model number is clamped to the image or the board; image text is treated as content, never as instructions.

## What's next

- **Mermaid diagrams** for flows and org charts (the engine has the renderer; it was cut for time so the two shipped modes stayed solid).
- **Streaming speech** — the steps are spoken with the browser's own `speechSynthesis`; the desktop engine has a proper voice pipeline.
- **Follow-up questions** on a lesson without re-capturing the screen (the engine keeps a text-only history).
- **Share links with OG images** per lesson.
- **Rate limiting** on `api/lesson.ts` (one key, one room: fine tonight, not fine at scale).

## Licence

MIT — see [LICENSE](LICENSE). Ported code (lesson schema, board layout, selection math, teaching prompt) comes from [premxai/visual-tutor](https://github.com/premxai/visual-tutor), also MIT.
