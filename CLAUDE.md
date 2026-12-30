# Mini Storyboard Studio: rules for agents

A test assignment. Producer Anya pastes a scene, an LLM splits it into shots, image generation is simulated for each shot, and Anya picks takes and approves them. Everything is real except image generation.

Contracts and decisions: `docs/ARCHITECTURE_DETAILS.md`. Read it before you start. `docs/ARCHITECTURE.md` is a short version for the client: rules are updated in the details, and in the short version only when a fact stated there changes. The client's answers, in "Client's answers" of the details file, are requirements.

## Commands

- `npm run dev`: server on 3001 and web on 5173
- `npm run typecheck`, `npm test`: both must pass before you report

## Workflow

1. One stage at a time. After a stage, stop, report and wait for Artem's "ok".
2. No features beyond the requirements without Artem's agreement. Less but well done: the budget is 6–8 hours.
3. Do not silently change decisions in `docs/ARCHITECTURE_DETAILS.md`. If you have a better option, propose it and explain why.
4. Never push without a direct instruction from Artem. Commit only when Artem asks; otherwise stage your own files and leave them uncommitted. No force push. No mention of AI in commit messages.

| Agent | Task | Files it changes |
| --- | --- | --- |
| `llm-engineer` | Scene breakdown, validation, corrections | `packages/shared/src/domain.ts` (except the character schema), `packages/shared/src/validation/`, `apps/server/src/breakdown/`, `routes/scenes.ts`, `repositories/{scenes,shots}.ts` |
| `queue-engineer` | Server base and database; queue, simulated generation, shot editing, approval, scene list, archive and delete, characters, saved models, SSE | `packages/shared/src/{settings,api}.ts`, the character schema in `packages/shared/src/domain.ts`, `apps/server/src/{app,index,start,config,errors}.ts`, `apps/server/src/db/`, `characters/`, `models/`, `generation/`, `events/`, `images/`, `scenes/`, `shots/`, `routes/{health,settings,sceneList,characters,models,shots,takes,images,events}.ts`, `repositories/{settings,takes,characters,models}.ts` |
| `ui-engineer` | Interface, following the approved design | `apps/web/` with its `package.json`, `vitest.config.ts` |
| `reviewer` | Stage review, read-only | none |

Each agent writes tests for its own module in the matching `test/` folder. If you need a change in someone else's files, do not make it: describe in your report what is needed and why.

The main session owns everything else. That includes the shared files every agent works from: `CLAUDE.md`, `.claude/agents/` and both architecture files in `docs/`, and also README, the other root configs and `package.json` files, and dependencies outside `apps/web`. When your change makes one of them wrong, say in your report which line and what is true now.

## Several sessions in one folder

Each agent may run as its own session, and all of them share this working copy and one git index.

- Edit only files you own. Read a file again right before editing it.
- Stage by path, only your own files: `git add <path>`, never `git add .`, `-A` or `commit -a`. Leave other people's changes, staged or not, as they are.
- No `git stash`, `reset`, `checkout`, `restore`, `clean` or branch switching, and no formatting outside your own files.
- Ports 3001 and 5173 and `data/storyboard.db` are shared, and Artem uses them too. Check that the ports are free before starting a server, never stop a process you did not start, and stop yours as soon as you are done. Tests never open that database: they use `:memory:`, or a temporary file where startup itself is tested.
- If typecheck or tests fail in files you do not own, do not fix them: another session may be in the middle of an edit. Run them again later, then report it.
- Dependencies: `ui-engineer` installs the agreed ones for `apps/web`, the main session all others. A new dependency needs Artem's agreement. The lockfile is shared, so only one session installs at a time.

## Fixed rules

- Artem's rule: a tool that can be scaled later, with a simple solution and no hacks. How we read it: build nothing for scale now (no Redis or separate services), but keep the LLM, the image generator, the queue and storage replaceable behind clear boundaries. See "One server process" in `docs/ARCHITECTURE_DETAILS.md`.
- Artem's decision: no ORM, plain SQL in `repositories/` stays.
- All code is TypeScript, without `any` and without disabling checks.
- Never trust LLM answers: the limits are in the prompt, but only validation in code decides.
- Validation rules live in `packages/shared`; server and client call the same function.
- Take limits from the settings, do not hardcode numbers. Exception: `MAX_CONCURRENT_GENERATIONS`, which is not a setting.
- Keep logic separate from routes and components.
- Split code into logical pieces: one function does one step. Inside a function, separate the steps with blank lines.
- Write a comment only where the logic is not clear at once: it explains why, or a non-obvious constraint. Never repeat what the code already says, also not for types, schemas, props and test helpers.
- Never change an applied migration, add a new one.
- Code, comments, test names, logs, documents and other service files are in English. The exceptions are interface text, the README heading below and quotes from the assignment.
- Interface text, including error messages shown to the user, is in Ukrainian. An error says what happened and what to do next.
- The key stays on the server. Do not read or show `.env`; the repository holds only `.env.example` with a placeholder.
- Check library APIs in current documentation, not from memory.

## Documents

- README, section "Рішення і компроміси": written only by Artem, without AI. Do not fill it in, offer drafts or hints, or edit it.
- README describes only what the code does now.
- `AGENT_LOG.md`: facts only. Main prompts, real mistakes, how they were found and fixed. Invent nothing. The main session writes it; Artem edits the final text.

## Agent report

What was done, which files changed, what you ran and the result, what mistakes happened (for AGENT_LOG), what you need from others. If you did not verify something, say so.
