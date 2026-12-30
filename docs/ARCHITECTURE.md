# Architecture

Mini Storyboard Studio turns the text of a scene into shots, generates pictures for them and lets the user approve the best ones. This is the short version. Full rules, routes and known limits are in [ARCHITECTURE_DETAILS.md](ARCHITECTURE_DETAILS.md).

## Parts

```
browser (apps/web) ──REST /api──▶ server (apps/server) ──▶ SQLite, image files
                   ◀────SSE──────                      ──▶ Gemini
                                                       ──▶ ImageGenerator (simulation)

packages/shared: types, schemas and rules used by both
```

- **The page** (React) shows the state of the server and sends commands. In development Vite serves it and passes `/api` on to the server.
- **The server** (Fastify) is one process. It saves everything, talks to Gemini and runs the generation queue.
- **The shared package** holds the validation rules. The page uses them while the user types, and the server checks again before it saves.

Gemini and the image generator stand behind small interfaces, `LlmClient` and `ImageGenerator`. A real image generator can replace the simulation without changing the queue.

## From text to approval

1. The user pastes a scene and presses "Розбити на шоти". The server saves the text first, so it is not lost if something fails later.
2. The server sends the scene and the characters to Gemini in the background. The page shows the elapsed time.
3. Code checks the answer and asks Gemini to correct it if needed. The shots appear on the board in order.
4. The user starts one shot or all of them. Every start makes a new *take*, one generated picture. Old takes stay.
5. Takes wait in the queue, run and arrive on the board by themselves.
6. The user compares the takes and approves one per shot. The bar on top counts approved shots.

A shot can be edited at any time. A new duration only removes the approval. Any other change also makes finished takes stale: they stay visible but cannot be approved.

## Data

Everything is stored in SQLite, in `data/storyboard.db`. Pictures are files in `data/images`.

| Table | Holds |
| --- | --- |
| `scenes` | Text, state of the breakdown, its error or remarks |
| `shots` | Duration, characters, action, line, place, time of day, outfits, the approved take, a version |
| `takes` | Status (`queued`, `generating`, `done`, `error`), prompt, place in the queue, the version of the shot it was made for |
| `characters` | Name, look, starting outfit; shared by all scenes |
| `settings`, `models` | Limits, and the saved Gemini models |

A take is stale when its version differs from the version of its shot. Staleness is computed, not stored. Broken limits are computed too, against the current settings.

## Scene breakdown

Gemini gets the scene with numbered lines, the characters, the limits and a JSON schema. For every shot it also names the scene lines that the shot covers. Its answer is never trusted as it is. Code checks:

- the form of the JSON;
- the duration: from 2 to 6 seconds;
- the characters and the speaker: only those in the list;
- the length of a line: at most duration × 2.5 words, rounded down;
- the dialogue: words of the scene must not be lost, changed, reordered or given to someone else;
- the line numbers: every line of the scene is in some shot, except headings, directions and names alone.

The numbers above are defaults that can be changed in the settings.

If something is wrong, Gemini gets a list of the exact problems: the shot, the rule, the actual value and the limit. There is one first request and up to two corrections. The best answer is kept: the one with the fewest lost words, then with the fewest problems.

What the user sees when problems remain:

- **Some shots are bad.** The board opens with all shots in order. A bad shot is marked with the reason, and it cannot be generated until it is fixed. A remark about the text can also be accepted as it is.
- **Part of the scene is missing.** A remark above the shots quotes the missing text.
- **No answer could be used.** There is no board. The page gives the reason and a retry, and the text is kept.

One request may take 90 seconds, and the whole breakdown 5 minutes. A reserve model can be chosen in the settings. If the main model is overloaded, does not answer in time or has reached its request limit, the reserve takes over for the rest of that breakdown. This does not use up a correction.

## Generation queue

The queue is the `takes` table, so it survives a restart. At most 3 takes run at once in the whole app, whatever the number of scenes and users. The user can change the order of waiting takes.

The simulation waits from 5 to 20 seconds, fails about once in 5 times, and otherwise returns a link to a picture on picsum.photos. The server then downloads the picture. A take is `done` only after its file is saved, so the board never depends on a foreign link. The generation and the download may take 2 minutes together.

A failed take keeps its reason, frees its place and does not affect the others. It is not repeated automatically.

After a restart, interrupted takes go back to the front of the queue. An interrupted breakdown is marked as failed and can be repeated with one click.

## Live updates

Commands go to the server as ordinary REST requests. Changes come back through one stream, `GET /api/events` (Server-Sent Events). An event carries the whole changed object, such as a shot with all its takes, and the page puts it into its cache. Nothing is polled.

The server keeps no history of events. After every connection the page reads the current state again, so a missed event does no harm. If an event arrives during a read, the page reads again and does not show older data.

## Settings and the key

The settings page holds the shot limits, the speech rate, the number of corrections and the models. They are stored in the database and used from the next breakdown. Checks of existing shots use new limits at once.

The Gemini key is only in `.env`, as `GEMINI_API_KEY`. The server never sends it to the page or writes it to the log. Without a key the app starts and explains what to do. Tests use a substitute and need neither a key nor the network.

## Main limits

- **One server process.** The limit of 3 and the events live in its memory. A second process on the same database would break them; the fixed port 3001 prevents this on one machine.
- **Line numbers are what Gemini claims.** If it names a line but does not really show it, code notices this only in the recognised speech of listed characters.
- **Plain text is ambiguous.** Code finds speakers by the way their names are written. An unusual layout can cause a false remark or hide a lost line. If no speaker is recognised, the page says that the dialogue was not fully checked.
- **People who are not in the character list** cannot speak in a shot. Gemini is asked to quote their words in the action, and a changed wording there is not noticed.
- **Meaning is not checked.** Code cannot tell whether an outfit, a place or an action is right for the story.

## Where to look

| Folder or file | Purpose |
| --- | --- |
| `packages/shared/src/validation` | Rules for shots and dialogue |
| `packages/shared/src/{domain,api,settings}.ts` | Types, schemas, defaults |
| `apps/server/src/breakdown` | Prompt, Gemini, checks, corrections |
| `apps/server/src/generation` | Queue, simulated generator, recovery |
| `apps/server/src/images` | Downloading and storing pictures |
| `apps/server/src/shots` | Editing and approval |
| `apps/server/src/events` | Live updates |
| `apps/server/src/routes` | HTTP API |
| `apps/server/src/db`, `repositories` | Migrations and SQL |
| `apps/web/src/board` | The board |
| `apps/web/src/store` | Server state on the page |
