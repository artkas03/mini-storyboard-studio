# Architecture: details

Short version: [ARCHITECTURE.md](ARCHITECTURE.md).

How Mini Storyboard Studio is built: its modules, data, HTTP API, main processes and interface, with the reasons for the choices and the known limits.

## Modules

```
apps/web  ──HTTP /api, SSE──▶  apps/server  ──▶  SQLite (data/storyboard.db)
     │                              ├──▶ Gemini (scene breakdown)
     └────▶ packages/shared ◀───────┘    ImageGenerator (simulation)
```

In development Vite serves the page and passes `/api` on to the server.

| Module | Responsible for | Does not |
| --- | --- | --- |
| `packages/shared` | Types, Zod schemas, settings, validation rules | Touch the network, database or React |
| `apps/server/src/db`, `repositories` | Schema, migrations, SQL | Contain business rules |
| `apps/server/src/routes` | HTTP: parse the request, call a module, respond | Contain logic |
| `apps/server/src/breakdown` | Prompt, LLM call, validation, correction loop | Know about HTTP |
| `apps/server/src/scenes` | Scene list, deleting a scene | Know about HTTP |
| `apps/server/src/characters` | Creating and changing characters | Know about HTTP |
| `apps/server/src/models` | Adding and editing a model after a check | Know about HTTP |
| `apps/server/src/shots` | Shot as the client sees it, editing, approval | Know about HTTP |
| `apps/server/src/generation` | Queue, `ImageGenerator`, which shots may run, recovery after a restart | Know about HTTP |
| `apps/server/src/images` | Downloading and storing generated images | Know about HTTP routes or the queue |
| `apps/server/src/events` | Telling clients what changed | Store state |
| `apps/web` | Interface: scene list, a new scene, its breakdown, the board, settings | Decide what is valid: rules come from `shared` |

`packages/shared` is consumed as TypeScript source without a build step, so `npm run dev` has no intermediate steps.

## Data model

Schemas: [`packages/shared/src/domain.ts`](../packages/shared/src/domain.ts), tables: [`apps/server/src/db/migrations.ts`](../apps/server/src/db/migrations.ts).

Choices that need an explanation:

| What | Why |
| --- | --- |
| `Scene.breakdownStatus`, `breakdownError` | The LLM request takes long. Without stored state a page reload would lose "in progress" or the error text |
| `Scene.breakdownStartedAt` | The elapsed time survives a reload and a retry |
| `Scene.breakdownModel` | `{name, isReserve}`: which model made the shots. A copy of the name, because saved models can be edited and deleted. `null` until a breakdown succeeds and for older scenes |
| `Scene.breakdownIssues` | A lost fragment of the scene may belong to no shot |
| Only a part of a shot's issues is stored | Broken limits are computed on read against current settings, so they never go stale. `Shot.breakdownIssues` are stored: mismatches with the scene text, which cannot be rechecked after a manual edit |
| An issue is `{code, message, actual, limit}` instead of a string | One object gives both the explanation for Anya and exact values for the correction request |
| `Scene.archivedAt` | `null` means active. A time instead of a flag shows when the scene was archived |
| `Take.startedAt`, `finishedAt` | `startedAt` lets the board show how long a generation has been running; `finishedAt` is not shown |
| `Scene.breakdownErrorCode`, `Take.errorCode` | The interface reacts to the reason, for example a missing key or a wrong model name, without reading the text |
| `takes.queue_position` in the database | Queue order, which the user can change |
| `takes.seq` in the database | Order in which takes were made: two takes may share `createdAt` |
| `Settings`, `Character`, `Model` as tables | Settings live on the server; characters and models are shared by the whole app |

Staleness is not stored: `take.shotVersion !== shot.version`. The version grows with a shot edit that changes more than the duration, and it can grow with a new look of a character or when an approval is removed after one, see [Characters](#characters).

The shot schema deliberately does not check limits, because an invalid shot is also stored and shown.

Applied migrations are never changed, new ones are added.

The database itself guarantees: one active generation per shot (partial unique index), a unique `seed`, a unique shot number within a scene.

## HTTP API

An error is always `{ error: { code, message, fields? } }`; `message` is in Ukrainian and safe to show.

| Route | Action |
| --- | --- |
| `GET /api/health` | Server is up, whether a key is set (never the key) |
| `GET`, `PUT /api/settings` | Limits, number of corrections, `llmModelId`, `reserveLlmModelId` (`null` for none; must differ from the main one). A wrong id gives `400` with that field |
| `GET /api/models` | Saved models in order of creation |
| `POST /api/models` | `{title, name}`; `201` with the model. Google is asked first, see [Models](#models) |
| `PATCH /api/models/:id` | `{title?, name?}`; `200` with the model. Google is asked only about a new name, see [Models](#models) |
| `DELETE /api/models/:id` | `204`; `404` for an unknown one, `409` for the main or the reserve one |
| `GET /api/characters` | Characters |
| `POST /api/characters` | `{name, look, outfit}`; `201` with the character; `409` with `fields.name` if the name is taken |
| `PATCH /api/characters/:id` | Any of the three, see [Characters](#characters); returns the character; `409` as above. A repeat changes nothing and sends no event |
| `POST /api/scenes` | `{sourceText}`: save the text and start the breakdown; `202` |
| `GET /api/scenes/:id` | Scene and shots with `issues` and `takes`, oldest take first |
| `POST /api/scenes/:id/breakdown` | Retry after a failure; `409` if running or already split |
| `GET /api/scenes?archived&cursor` | A page of the scene list, see [Scene list](#scene-list) |
| `PATCH /api/scenes/:id` | `{archived}`: archive or restore; returns the scene. A repeat changes nothing and sends no event |
| `DELETE /api/scenes/:id` | Permanently delete with shots, takes and images; `204`, a repeat gives `404` |
| `PATCH /api/shots/:id` | Change `action`, `line`, `duration` or `characters`, see [Shot editing](#shot-editing); returns the shot |
| `POST /api/shots/:id/takes` | New take; `202` with the shot; `409` if one is active or the shot has issues |
| `POST /api/scenes/:id/takes` | Run all eligible shots, see [Generation queue](#generation-queue); `202` with `{shotIds}`, empty if there is nothing to run |
| `PUT /api/shots/:id/approval` | `{takeId}`, see [Approval](#approval); returns the shot |
| `DELETE /api/shots/:id/approval` | Remove the approval; version and takes stay, unless a character got a new look meanwhile, see [Characters](#characters). Without an approval nothing changes and no event is sent |
| `POST /api/scenes/:id/approvals` | `{approvals: [{shotId, takeId}]}`, see [Approval](#approval); returns `{approved, skipped}` |
| `POST /api/scenes/:id/approvals/undo` | The same body; removes these approvals; returns `{shotIds}` |
| `POST /api/takes/:id/move` | `{afterTakeId}`: move a waiting take right after another one, `null` for first; returns the queue, see [Generation queue](#generation-queue) |
| `GET /api/queue` | The generation queue of the whole app, see [Queue view](#queue-view) |
| `GET /api/takes/:id/image` | The stored image; `404` if the take is unknown, not done or its file is missing |
| `GET /api/events` | SSE stream |

### Characters

Characters are shared by all scenes and cannot be deleted. The id never changes. Names are unique by `toNameKey`, because the breakdown finds speakers by name. A name starts with a letter and holds only what the parser recognises, up to 40 characters; the rule is in `packages/shared`.

What an edit does to shots that exist:

| Changed | Effect |
| --- | --- |
| Look | The version of every shot that shows the character and has no approval grows, in all scenes, so its finished and generating takes become stale. Approved shots stay as they are, because a removed approval cannot be given back to the same picture. Waiting takes get the new look at once in any case and keep their place |
| Outfit | None: it is only a default. Stored shots keep theirs; it applies to later breakdowns and to a character newly added to a shot |
| Name | Waiting takes get the new name at once. Nothing becomes stale |

Removing an approval raises the version if the shot has takes of the current version with an old look; takes with the new look keep up with it. Only look and outfit are compared, not the whole prompt, so a new name alone never does this: removing an approval by accident after a rename does not make a good picture unusable. The rule is `takesLostWithApproval` in `packages/shared`: the server uses it whenever an approval is removed and nothing else raises the version, and the page uses it to warn beforehand.

Takes with the old look become stale, because otherwise "run all" would skip shots that already have a picture, and one scene would mix two looks.

A new character must be added before the scene is split: a finished breakdown cannot be repeated. For a scene that is already split, add the character and make a [new version](#pages) of the scene. If the model put such a name into a shot anyway, a character with that name can be put in its place later, see [Board](#board).

Known limits:

- The action text of old shots keeps the previous name.
- A take that is generating for an approved shot when the look changes arrives with the old look, also when a restart interrupts it and it is generated again. It is marked as stale once the approval is removed, not while the approval stands.
- If a scene that is split after a rename still uses the old name, that character's lines are not checked and may be lost without a warning. The warning `text_not_checked` appears only if no other cue is recognised.

### Models

- The settings point to a saved model by id. A new database starts with `gemini-3.8-flash`, saved and selected.
- A name is saved without `models/` and is unique ignoring case. Title and name can be edited, also for the selected model: the settings hold its id, so the next breakdown uses the new name, and a running one keeps the name it read at the start.
- A reserve model is optional. Both models are read once at the start of a breakdown. When the main one fails with `overloaded`, `timeout` or `rate_limited` (429; Google counts limits for each model), the same request goes to the reserve, which stays for the rest of that breakdown; the switch does not use up a correction. If the reserve fails too, its error code is stored, and the text says that both were tried. A `PUT` of the settings without `reserveLlmModelId` means none.
- Before saving a new name, on adding or editing, the server asks Google whether the model exists and can generate text (`CheckModel` in `breakdown/`, 10 s, one free request). An unknown name is `400` with `fields.name`, a duplicate is `409` with `fields.name`. If the check could not be made, for example without a key, the answer is `503 model_not_checked` without `fields`, and nothing is saved. A name in another case is a new name. If the name is refused, a new title in the same request is not saved either.
- After the check the server reads the models again, because another request may have taken the name, or edited or deleted the model. Nothing is awaited between that and the write; the unique index is the last guard.
- Closing the page or stopping the server cancels the check.
- Models send no event: a tab with an old list gets these errors and reads the list again.
- In a database from before models were saved, the model name in the settings becomes the first record and stays selected.

### Shot editing

The body holds any of `action`, `line` (`{speaker, text}` or `null`), `duration`, `characters`; fields left out stay as they are. So every limit an LLM answer can break can also be fixed by hand.

- The whole edited shot is checked with `checkShot` against current settings, not only the changed fields. If any limit is broken, the answer is `400` with `fields` and nothing is saved. A shot that breaks two limits must therefore be fixed in one request, and while a limit is broken, even an edit that changes nothing gets `400`.
- An edit that changes a value removes the approval. If it changes anything but the duration, it also increments `version`: finished and generating takes become stale, and a `queued` take gets the new prompt and version in the same transaction, keeping its place and seed. Only `shot.updated` is sent.
- A new duration alone keeps the version, because the picture does not show it: takes stay valid, also waiting and generating ones, and the same take can be approved again. If a character got a new look since the approval, the old picture becomes stale, as with any removed approval. The rule is `editEffect` in `packages/shared`, used by the server and the page; it compares values, not the fields that were sent.
- Otherwise an edit that changes nothing after trimming returns the shot as it is: no new version, the approval stays, no event. Sending the same `line` for a shot with stored `breakdownIssues` only clears them: the version, takes and approval stay, and `shot.updated` is sent. If the duration changes in the same request, the approval is removed and the takes stay.
- Stored `breakdownIssues` are cleared only when the body contains `line`: they are about the line, and fixing the duration does not fix them.
- A character added to a shot wears the default outfit of the character; the outfit of a removed one is dropped.
- A generation that is already running is not cancelled. It finishes with the old prompt and blocks a new take of the shot until then.

### Approval

- Only a finished take of the current version can be approved: `409` otherwise, `404` for a take of another shot.
- Approving another take moves the approval. An edit or `DELETE` removes it.
- Issues of the shot are not checked when a take is approved by hand: after a settings change a finished take can still be approved.
- Approving all takes the pairs the page shows, because the server does not know which take is on the card, and saves everything in one transaction. It is stricter than an approval by hand: it skips a shot with issues, with a waiting or generating take, or whose newest take failed, even when the shot has older good takes. The rule is `approveAllRefusal` in `packages/shared`. Skipped pairs come back with `shot_not_found`, `take_not_found`, `already_approved`, `has_issues`, `active_take`, `last_take_failed`, `stale` or `unfinished`.
- Undo gets the `approved` list back and removes an approval only if the shot still has that take.
- Each changed shot sends one `shot.updated` after the transaction, so all of them carry the final progress.

### Queue view

`{ items: [{ takeId, shotId, shotN, sceneId, sceneTitle, status, startedAt }] }`, only `queued` and `generating` takes of all scenes, because they share the limit of 3. Running takes come first, then waiting ones by `queue_position`.

After a scene is deleted its takes are not listed, although a cancelled generation holds its slot until it has really ended.

### Error codes

The text stays in `breakdownError` and `Take.error`; a stable code is stored beside it, `null` when there is no error. Records saved before the codes existed have a text without a code, so the client must accept that.

| Field | Codes |
| --- | --- |
| `Scene.breakdownErrorCode` | `missing_key`, `invalid_key`, `model_not_found`, `request_rejected`, `rate_limited`, `overloaded`, `timeout`, `network`, `blocked`, `unusable_answer`, `interrupted`, `internal` |
| `Take.errorCode` | `generation_failed`, `internal` |

When corrections were cut short, the status is `ready` and the code names the cause of the interruption.

### Images

`Take.imageUrl` is an absolute `https` URL, as the simulation gets from picsum. `takeSchema` accepts nothing else, and the queue marks a take as failed if the generator returns another kind of URL.

The queue downloads the image to `data/images/{takeId}.{ext}` while the take holds its slot, and only then marks the take as done. JPEG, PNG and WebP up to 20 MB. If the source fails, the take ends with `generation_failed`; if our disk fails, with `internal`. A failed or cancelled save leaves no file, not even a temporary one.

If the file of a finished take is missing, nothing downloads it again: the route answers `404`, the take stays `done`, the page shows "Зображення не завантажилось" with a reload button, and the take cannot be approved on the page. For "run all" such a take counts as finished, but a new one can be started by hand.

The page shows images only through `GET /api/takes/:id/image` (`takeImagePath` in `packages/shared`), never through `imageUrl` itself.

The server downloads only the address that the generator returned and the database stores; a client cannot give one. Redirects are followed to any host, and only the first address must be `https`. That is fine for picsum, but a real service that is not fully trusted would need a check of every redirect.

### Scene list

Response: `{ scenes, nextCursor, archivedCount }`, 30 scenes a page, by `createdAt` and then `id`, both descending. The cursor is the position of the last scene, not a reference to it, so pages have no gaps or repeats when scenes are added, archived or deleted between requests. A scene in the list has all scene fields except `sourceText`, plus `progress`. The page groups scenes by local day, so the server knows no time zone. `archived=true` returns only the archive; `archivedCount` counts it in both lists.

How the page uses it:

- A day can be split across two pages, so its group grows when the next page arrives. While `nextCursor` is not `null`, the oldest loaded day may be incomplete, so no count is shown for it.
- Scenes from pages and events are merged by `id`. An event about a scene older than the loaded part is skipped: that scene comes with its own page.
- After a reconnect the list is read again as far as it was loaded.

### Archive and delete

| Work in progress | Archive | Delete |
| --- | --- | --- |
| Breakdown running | Finishes and is saved | The LLM request is cancelled, a late answer is discarded |
| Takes in the queue | Are generated as usual | Disappear with the scene |
| Take generating | Finishes and is saved | Generation is cancelled, a late result is discarded without an error |

Archiving only hides a scene from the list: it can still be opened and worked on. Deleting is permanent, so the interface asks for confirmation. SQLite foreign keys delete the shots and takes of the scene.

Deleting reads the take ids, deletes the row, then without a pause cancels the breakdown and the generations and publishes `scene.deleted`, and only then removes the image files. The row goes first: if that fails, nothing is cancelled. A download that ends after the cancel removes its own file. A file that cannot be removed is logged; a crash can leave a stray file, never a scene without its files.

### SSE

- `scene.updated {sceneId, scene, progress, archivedCount}`: a scene was created, or its breakdown or archive state changed. A new scene is sent with status `processing` and progress 0 / 0; a client that does not know the id adds it to the list. It carries the scene text, unlike an item of the scene list, but no shots: when an open scene becomes `ready`, the client reads `GET /api/scenes/:id`.
- `shot.updated {sceneId, shot, progress}`: a shot with all its takes. `progress` keeps the counter right for scenes that are not open.
- `queue.updated {items}`: the whole queue, same shape as `GET /api/queue`. Sent once per group of changes: after takes are queued, after a take ends and the next one starts, after a waiting take is moved, and after a scene is deleted. A move without effect sends nothing.
- `characters.updated {characters}`: the whole list, once per real change. A new look also sends `shot.updated` for every changed shot.
- `scene.deleted {sceneId, archivedCount}`: an open board of this scene closes with an explanation, the list removes it.

Every event carries the whole object it names, not a difference, so repeats are safe. Event history is not kept: after every (re)connect the client reads the scene list, the queue, the characters and the open scene again. It connects first and reads second; if an event about the same object arrives during a read, it reads again, so an older response does not overwrite a newer event. The server sends a comment ping every 15 s to keep the connection open, and ends the streams when it stops.

Changes of settings and models send no event. `issues` of every shot are computed from settings, so after saving them the page reads its scenes again. Other open tabs show the old state until they read it again.

## Scene breakdown

1. The text is saved before the LLM call, status `processing`. The request runs in the background.
2. The prompt contains the scene with numbered lines, characters and current limits. A line that starts with a lower-case letter continues the line above and gets no number of its own, unless it starts with a name and a colon, or the line above is empty, a heading or a name alone. For every shot the model names the lines it covers, in `source`. A JSON schema defines the answer format. Settings and the names of the main and the reserve model are read once at the start.
3. Code checks the answer: JSON shape, duration, characters, words `<= duration × rate`, dialogue text, and that every numbered line is in some shot, except headings, directions and names alone. `source` is not stored, and a missing or unreadable one counts as no numbers for that shot. If the model forgot a number, a line of three or more words also counts when a shot repeats it word for word.
4. On problems a correction request names the shot number, rule, actual value and limit. Total requests: 1 + `llmCorrectionAttempts` (default 2), plus one if the [reserve model](#models) takes over. Repeats after a 503 are not counted here.
5. Result:
   - all correct: `ready`;
   - some shots invalid: `ready`, order preserved, those shots will not be generated until fixed;
   - no usable JSON in any attempt: `failed`, no board, a reason and a retry.

If attempts differ, the kept answer is the one with the fewest lost words; if equal, the one with the fewest issues; if that is equal too, the later one. Lost words go first because a flagged shot can be fixed by hand, but a lost line has no shot. Words replaced by a changed line do not count as lost.

A failed request, such as a network failure, 429 or a bad key, does not use up a correction. An overload, a timeout and 429 go to the [reserve model](#models), if there is one. Otherwise the scene is `failed` at once with a clear reason, and its text is kept. If a correction request fails when a usable answer already exists, that answer is kept: `ready`, bad shots flagged, and `breakdownError` says that corrections were cut short. For 429 the reason depends on the limit: when Google names a daily one (`PerDay` in `quotaId`), it advises another model or tomorrow, otherwise a short wait. Unreadable entries of that answer are skipped. The code is `rate_limited` in both cases. Only a 503 is retried with the same model, up to 2 times with a pause. If it stays, or Gemini answers with another 5xx, that is `overloaded`.

Time limits: 90 seconds for one Gemini request including its 503 retries, and 5 minutes for the whole breakdown, both models together. The second limit exists so that slow corrections do not add up.

Why 90 seconds: an overloaded model can hang without answering. On 2026-12-29 `gemini-3.8-flash` gave nothing in 3 minutes, while `gemini-3.6-flash` split the same scene in about 25 seconds. A quick error or a switch to the reserve is worth more than a longer wait. The cost: without a reserve model, a correct answer slower than 90 seconds on the first request ends in an error, and the user tries again. The limit is the same with and without a reserve, for simplicity.

The reserve gets its own 90 seconds for each request. If the main model times out on the first request, 3.5 minutes are left: the reserve can use its full 90 seconds, and at least 2 minutes remain for corrections. After a later switch it gets what is left of the 5 minutes. Once they are over, the reserve is not called. If time runs out during a correction, the usable answer is kept as described above.

If the database is unavailable when the breakdown ends (locked by another program, disk full), the write is repeated every 5 s until it succeeds or the server stops. The answer is kept in memory and Gemini is not asked again; the scene stays `processing` meanwhile. Any other write error is not repeated: the scene becomes `failed` with `internal`. If that cannot be saved either, the error is logged and the scene stays `processing` until a restart. The queue uses the same function, `writeWhenAvailable` in `db/open.ts`.

If Gemini blocks the scene text or its own answer (`SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`), that is a failed request with a refusal message, not an unusable answer.

On server start the port is taken first, then the database is opened and migrated, and a scene left in `processing` becomes `failed` with a retry. Requests wait until this is done. If the port is taken, the database is not touched.

### Dialogue check

Where a speech starts:

- A cue is the name of a listed character with any number of marks, such as `(O.S.) (CONT'D)`, followed by a colon or the end of the line. Without a colon the name must be in capitals. An empty line may follow the name. Asterisks around the name, as in `**CLAIRE**`, are ignored.
- Parentheticals are not spoken and are ignored.

Where it ends:

- The first paragraph is certain speech. Later paragraphs are possible speech, because plain text does not separate them from action.
- A speech ends at the next cue, at a scene heading (`INT`, `EXT`), at a name or direction in capitals (with a colon on any line, without one only at the start of a later paragraph), or at a later paragraph that contains the speaker's own name.
- A line in capitals without a colon inside a paragraph counts as another speaker's name only if the line before it ends a sentence (`.`, `!`, `?`, `…`) and the line directly below is not empty and does not start with a lower-case letter. It does not end the speech, but it and what follows are then only possible speech, like a later paragraph. Otherwise it is ordinary speech, and losing it is reported.
- `Waiter: …` in ordinary letters is taken for another speaker only if the scene writes a listed character the same way. Such a name has up to three capitalised words or one lower-case word. The line may still be the character's own `Note: …`, so from there on the speech is only possible speech.

What is checked:

- Every shot line must be a continuous run of words of one speech, in scene order. Punctuation and case are ignored. A changed or misplaced line is an issue of its shot.
- A line given to the wrong character is an issue of its shot, `wrong_speaker`; `limit` holds the id of the right speaker, or the name from the scene if that person is not in the list. The second case needs at least one recognised speech of a listed character. In `Waiter: …` it means the words without the name.
- The first paragraph must be complete. If shots use later paragraphs, everything up to the last one used must be complete too. Missing words are an issue of the scene; its message quotes about 200 characters at most.
- A line without words, such as "...", is accepted, but does not replace words. A blank line becomes `null`.
- Without any recognisable cue, code still checks that lines come from the scene, but cannot detect lost words or a wrong speaker. If any shot has a line, the scene then gets the warning `text_not_checked` in `breakdownIssues`, which asks Anya to check the dialogue herself. The warning causes no correction request and blocks no shot.

Known limits, because plain text does not settle these cases.

Lost without a warning:

- A line that the model claims in `source` but does not show, or shows only in part. Only the certain speech of listed characters is safe from this. At risk are action, people who are not in the list, later paragraphs, a character's own `Note: …`, a speech whose cue is not recognised, and the rest of a speech after a line such as `ONE: never lie.` or a shouted `NOW` between two full sentences.
- Even when the number is not claimed: a line in capitals without `!` or `?`, a whole line in parentheses, a short line that ends with a colon, action on the same line as a heading, and a short speech below the name of someone not in the list when a listed character says the same words.
- Everything outside the certain speech, if the answer has no valid number at all.
- The end of a later paragraph whose start is repeated by the same character's next speech. The issue may point at a correct shot, or there is none if that speech is lost too.

The order of action and a changed wording of people who are not in the list are not checked either. It helps to add such a person as a character before the scene is split, or to make a new version of it afterwards, see [Characters](#characters).

False warnings, each of which can cost up to `llmCorrectionAttempts` needless requests:

- An action line whose number the model forgot, because a shot describes it in other words.
- Text directly under a speech, without an empty line, counts as that speech: action, `Old man: …`, `Waiter: …` in a scene with names in capitals, or a name alone below a line without a full stop.
- Action after a speech with the same words as the same character's next line: `MAYA: One.`, the action `Silence.`, then `MAYA: Silence.`
- A correct line from a later paragraph in which the speaker says their own name, from a speech after `ONE: never lie.`, or from `Note: …` if the words just before it are not matched: the model dropped `Note:`, the previous shot of that speech has an error, or the shots are out of order.
- `Claire` alone on a line, `CLAIRE [O.S.]:` and `CLAIRE — text` are not recognised as cues. If only some names are written like that, a correct line may be flagged. If all are, Anya gets `text_not_checked`, but only when the answer has lines.

Accepted by mistake, or with the wrong reason:

- An action paragraph after a speech can pass as speech if it does not name the speaker.
- `Waiter: Your wine` given, together with the name, to the character who speaks just before.
- A later paragraph given to the wrong character is reported as `text_changed`, not `wrong_speaker`.

### Defaults filled in by code

- The prompt, the model's answer and the correction requests use character names, never ids. Code turns a name into the id; case, apostrophes and spaces do not matter. A name that is not in the list stays as it is and becomes an `unknown_character` issue: the prompt asks to mention such people, and quote their words, only in `action`.
- An outfit missing from the answer is carried over from the previous shots, or taken from the character. The code cannot verify that an outfit change is right in meaning.

### Gemini

`@google/genai` 2.x, `generateContent` with `responseMimeType` and `responseJsonSchema`; 3.x requires Node 22. The model is chosen in the settings from the [saved models](#models), by default `gemini-3.8-flash`: stable, with a free tier according to Google's pricing page (checked 2026-12-29). The key is only in `.env`. Tested with a real key on 2026-12-29: `gemini-3.8-flash` and `gemini-3.6-flash` both accept the request and schema. That day 3.8 often answered 503 (high demand), and one answer took over 2 minutes, retries included; the present [limit of 90 seconds](#scene-breakdown) would cut such an answer off.

The provider is hidden behind `LlmClient`, one method that returns text.

## Generation queue

- The queue lives in the `takes` table. The scheduler takes the lowest `queue_position` with status `queued` while fewer than `MAX_CONCURRENT_GENERATIONS` jobs are running (3 for the whole app).
- The user can move a waiting take. One take moves per request, because a whole order is stale as soon as a take starts. A move changes only the order, never the limit of 3.
  - If the take it was dropped after no longer waits, the moved one becomes the first waiting. If the moved take itself no longer waits: `409`. If either of them was deleted: `404`.
  - A move deals out the positions of the waiting takes again in one transaction, so they stay after the running ones, and interrupted takes still come first after a restart. A new take gets the highest position plus one.
- Running jobs are counted in memory, not by database rows. Otherwise deleting a scene would remove rows before the generations ended, and more than 3 could run at once.
- `ImageGenerator { generate({prompt, seed, signal}): Promise<{imageUrl}> }`. The simulation waits 5–20 s and fails about once in 5 calls. `signal` is aborted when the scene is deleted, the time limit is reached or the server stops. Time and randomness are injected so tests do not wait.
- A result is written only to an existing take with status `generating`. If it is gone, the result is discarded without an error, and no `shot.updated` is sent.
- A failure marks only its own take and frees the slot. There is no automatic retry.
- `shotVersion` and `prompt` are fixed when the generation starts; until then an edit updates them. If an edit during the generation raises the version, the finished take is already stale.
- "Run all" skips shots with issues, shots with an active take, and shots that already have a finished take for the current version. An exception: if the newest take of such a shot failed and the shot is not approved, it is included, because the user asked for another take and did not get it. So a repeated run fills the gaps and repeats failures, and another take of a finished shot is started by hand. The rule is `isIncludedInRunAll` in `packages/shared`, used by the server and the page.
- While the database is unavailable (locked, disk full, disk error), a result is written again every 5 s without generating again, and the take keeps its slot. A failed start is retried the same way, but the take stays `queued` and holds no slot.
- Any other write error is not repeated: the take ends with `internal`. If that cannot be saved either, the error is logged and the slot is freed; a take that was generating stays `generating` until a restart.
- Known limit: if neither the start of a take nor its error can ever be saved, it stays first in the queue and blocks the takes behind it. This was seen only with an artificial database trigger. Moving another take ahead of it helps only that take, and a move does not start anything by itself: the moved take starts when a running one ends, a new take is queued or the server restarts.
- Writes that are retried wait at most 500 ms for a lock held by another program, because waiting blocks the whole server. All other writes keep the default 5 s.
- On server start `generating` returns to `queued` with the same seed and runs before the takes that were waiting. If the version of the shot has grown meanwhile, the take gets the new prompt and version. Stopping the server does not mark running takes as failed.
- A generation may take 2 minutes, which cover the generation and the download of its image together. Then its `signal` is aborted, the slot is freed even if the generator ignores the signal, a late answer is dropped, and the take ends with `generation_failed`. A cancelled generation of a deleted scene holds its slot until it ends or reaches this limit. Stopping the server does not wait for the generator.

## Logging

The server logs JSON to the console with the logger built into Fastify (Pino). Besides HTTP requests and unexpected errors:

- `LLM request`, one for each request: scene, model, attempt, duration, tokens and outcome. For a usable answer also `problems` and `issues`, the broken rules by code with their counts.
- `Reserve model takes over`: scene, both models and the error code of the main one.
- `Generation started`, then `Generation finished` or `Generation failed`: take, shot, scene and duration, which includes saving the image. A generation cancelled because its scene was deleted or the server stopped has only the first.

These records hold no scene text, prompts, model answers or key.

## One server process

The app is deliberately built for one server process on one machine. A second process on the same database would break it: on start it takes over running generations and marks running breakdowns as failed, and the limit of 3 applies to each process separately.

What would change for several processes:

| Now | Where | What several processes need |
| --- | --- | --- |
| Running generations are counted in memory | `generation/queue.ts` | A count and a claim of a take in the database, in one step |
| On start every `generating` take and `processing` scene counts as interrupted | `generation/recovery.ts`, `breakdown/service.ts`, repositories, a migration | An owner and an expiry time for each job, renewed while it runs |
| The queue moves on when this process adds a take or ends a job | `generation/queue.ts` | A signal from other processes, or regular checks |
| A generation or a breakdown can be cancelled only by the process that runs it | `generation/queue.ts`, `breakdown/service.ts` | A signal; without it a late result is still discarded, but the slot stays taken and an image saved after the deletion stays on disk |
| Events reach only the clients of this process | `events/` | A shared channel behind `EventBus`. The page treats the last event about an object as the newest, so events would also need an order |
| An approval, an edit, a start, a move or a character name is checked, then written, relying on synchronous code | `shots/`, `characters/`, `generation/start.ts`, `generation/move.ts`, repositories | A transaction or a condition in the write itself |
| Migrations run on start, and the fixed port keeps a second process out | `start.ts`, `config.ts`, `db/open.ts` | Migrations as a separate step, or under a lock |
| Images are local files | `images/store.ts` | Another `ImageStore` with shared storage |

Several processes on one machine can share the SQLite file; several machines need another database. Such databases have asynchronous drivers, and this is the widest change: `better-sqlite3` is synchronous, repositories take its connection as an argument, and logic opens transactions itself. All repositories, the logic that calls them, `Changes`, the queue, the breakdown service and most routes would become asynchronous. The rules in `packages/shared`, the LLM client, the image generator, the HTTP contract and the page would stay.

Not obstacles: two simultaneous starts of one breakdown are excluded in the database; retry timers belong to a job of their own process; settings are read from the database every time.

## Interface

Decisions:

- Nodes and wires on a dark canvas, inspired by ComfyUI, in a fixed ordered layout. Users do not move nodes, so no positions are stored.
- Components in the style of shadcn/ui, with Radix for dialogs (`@radix-ui/react-dialog`) and menus (`@radix-ui/react-dropdown-menu`). `@dnd-kit/react` and `@dnd-kit/dom` are there for reordering the queue: dragging with the mouse and moving from the keyboard, with announcements for screen readers. Fonts are part of the app and are not loaded from the network.
- No narrating or helper sentences: counters, icons and meters, with the full phrase in `aria-label`. Shot statuses keep text plus an icon; error reasons and action buttons keep text.
- Light animations, switched off by `prefers-reduced-motion`.
- Notifications have one component for the whole page, `lib/toast.tsx`: green for success, blue for information, red for errors. At most three are shown. An error stays until it is closed, the others disappear by themselves, but not under the pointer or the focus. Errors of a shot, a field or a dialog are shown in their own places instead.

### Pages

- `/`: opens the newest scene that is not archived, or `/new` when there are none.
- `/new`: the characters, which can be added and edited here, and a form for the scene text, with a button that inserts the sample scene. Leaving with typed text asks first; the browser's Back button is not covered, because it cannot be stopped.
- `/new?from=:id`: a new version of a scene. The form starts with the text of that scene, and splitting it makes a separate scene. The old one is unchanged, and no link between them is stored. It is opened from the scene card on the board or from the scene's menu in the sidebar.
- `/settings`: shot duration limits, speech rate, number of corrections, the main model and an optional reserve one. Both are chosen from the saved models, where a model can also be added, edited or deleted. The form checks with `settingsSchema`, as the server does.
- `/scenes/:id`: depending on the breakdown, a waiting screen with the elapsed time, the reason of a failure with a retry, or the board. A scene that does not exist or was deleted gets an explanation.
- The sidebar has "Нова сцена", the scenes by local day with their progress, the archive in the same place, and the settings. Older scenes load on scroll, days can be collapsed, and a scene's menu makes a new version of it, archives, restores or deletes it. Every archived scene gets its own notification with the button "Повернути". The collapsed sidebar shows only icons and is the default in windows narrower than 1500 px.

### Board

- Order: a card with the scene text and the characters, the shots, a final card. The bar on top shows approved shots and the total length of the scene, "Затвердити всі" and "Згенерувати всі" with the number of shots each will take, and a strip of shots with widths by duration. When every shot that "Згенерувати всі" would take has failed, the button reads "Повторити невдалі".
- "Затвердити всі" approves the takes that the cards show, by the rule of the server (see [Approval](#approval)) and only when the picture has loaded. Without such shots there is no button. A notification tells how many were approved and has the button "Скасувати", which works from another page too. If nothing was approved, it tells why.
- A ruler in seconds stands above the strip. Both use one scale (`stripScale.ts`), so the border of a shot stands at its second. Labels come every 5 seconds, and less often when they would not fit.
- In the strip, a button that starts a generation replaces the status icon on hover or focus. It appears when a new take can be started, as on the card, but never for an approved shot, whose card does have the button. Segments about 44 px wide or narrower do not have it.
- A shot shows the picked take, otherwise the approved one, otherwise the newest finished one. A new take replaces a picked one unless the shot is approved. Approving a take, also from another tab, picks it, and removing the approval switches nothing. If an edit or the removal makes the picked take stale, the newest take that is not stale is shown, if there is one. Finished takes can be compared in a dialog that also shows the prompt. A failed take is not listed; its reason is shown if it was the last one.
- The queue panel lists what waits for Anya and the takes of all scenes. On narrow screens it is hidden, and only the shots that wait for Anya remain, in the bar.
- In the panel only waiting takes can be moved, also between takes of different scenes: with the mouse by a handle, or from the keyboard (Space, arrows, Space; Escape cancels). While a row is held, the panel keeps the rows of that moment. If the held take starts or disappears, the drag is cancelled with a message. The new order is shown at once, and moves are sent one by one.
- A picture opens in a dialog as large as the window allows, with the prompt and the other takes. It keeps its take when a new one arrives. A click zooms to that place and the next click zooms back; the second click of a double click is ignored. The wheel zooms around the pointer. A zoomed picture can be dragged or moved with the arrow keys. It opens from the card and from the shot dialog; there it has no approval, because saving the edits would remove it.
- If the reserve model made the shots, the scene card names it. The scene card has one line of characters: up to three names from the shots, and long names are cut. The button "+N" counts everyone who is not shown and opens the full list: first the characters of the scene, then the others under "Не в сцені". A character opens in a dialog, and a new one can be created from the line or from the list. A name that the model made up is shown but cannot be opened.
- A shot is edited in its own dialog, beside its picture. When the model named someone who was not in the list, and a character with that name has been added since, the button "Замінити на …" puts the character in place of the name, both in the frame and as the speaker.
- The dialogs for a shot, a character and a model ask before unsaved text is lost, however they are closed: "Скасувати", Escape, the cross or a click outside. In the shot and character dialogs, fields that were not touched follow changes from other tabs.
- The shot dialog checks limits with `checkShot` while typing and blocks saving. A note beside the buttons says what saving takes away: the approval, the current picture or both. It sends only changed fields. `line` is sent if it was edited, or with the button "Залишити репліку як є", which accepts a line that was flagged by mistake.

### State

- TanStack Query holds what the server sent. Events are written into its cache, and nothing is polled.
- Answers and events come over different connections, so `store/revisions.ts` counts what arrived about each object. A read overtaken by an event is repeated, and an answer to an action overtaken by an event is dropped.
- Approving, removing an approval and starting a generation are shown at once. They are not written into the cache until the server confirms them, so a refused action disappears by itself.
- After every connection to the event stream everything on the page is read again. If the server is down, the proxy answers with an error and `EventSource` gives up; the page opens a new stream after 1 s, then after longer pauses of up to 15 s. "Немає зв'язку" appears after 2.5 s.
- Chrome allows 6 connections per host, so a hidden tab closes its stream; when it is shown again, it connects and reads everything.
- When the server dies, the Vite proxy by default keeps the browser's stream open. `vite.config.ts` closes it, otherwise the page would silently stop updating.

## Known defects

None known.

## Client's answers

Received on 2026-12-29 and treated as requirements.

| Question | Answer | Where it lives |
| --- | --- | --- |
| Long lines | May and should be split across several shots. No word may be lost, and the order stays the same | Prompt and [dialogue check](#dialogue-check); what the check cannot notice is listed there under known limits |
| Scenes | A simple list of scenes with shared characters is enough. Even one scene would do, the list is a plus | `scenes`, `characters` |
| Limit of 3 | For the whole app, whatever the number of scenes and users | `MAX_CONCURRENT_GENERATIONS` and the scheduler |
| Phone | Anya works on a computer. A phone layout is not required; the time is better spent on a comfortable desktop board | `apps/web`. The existing narrow layout stays, but is not developed further |

The interface is in Ukrainian; the answers do not cover its language. The texts are in `apps/web`, and in `message` on the server and in `shared`.

## Versions

Node 20.19+ or 22.12+. To support Node 20 the project uses `better-sqlite3` 12, `vitest` 4, `concurrently` 9, `@google/genai` 2 and `jsdom` 29: their newer major versions require Node 22. `jsdom` is used only by the interface tests and asks for 22.13+ on the Node 22 line, so on 22.12 npm prints a warning for it. On Node 20 the only warning about the Node version is for `cookie`, which comes with Fastify and asks for Node 22: the app was installed and started on 20.20.2 with this warning.
