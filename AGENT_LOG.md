# Agent log

## Tools

I worked with Claude Code. The agents wrote the code, and the work was split by role:

- **UI engineer**: the interface design, which I approved, and the whole frontend in React.
- **Queue engineer**: most of the backend: the server and database, most API routes, the generation queue and the images.
- **LLM engineer**: the backend part that talks to Gemini: the prompts, splitting a scene into shots and checking the answer.
- **Reviewer**: reads the code and runs tests, but does not change code.
- **Main session**: the architecture, project setup, shared files and documents.

I set the requirements, made the main decisions, some of them from options the assistant proposed, and checked the result in the app. The instructions for the agents are in `CLAUDE.md` and `.claude/agents/`.

## Main prompts

The prompts are translated into English.

**1. The starting prompt.** One document with the requirements, the decisions already made, the traps in the test scene and six stages. The parts that shaped the code most:

> We pass the rules and limits in the prompt, but trust only the check in code.

> After each stage run the type check and the tests, say briefly what is ready and how I can check it, and stop.

**2. The rule for the architecture.** Given when the board was already there:

> Then we make a tool that can be scaled, but keep the solution simple, and NOT HACKY.

**3. The review.**

> Please run all the agents by their instructions and split the work between them. Ask them to read their own pieces of code and find what is wrong and whether anything needs fixing.

## Where the assistant was wrong

### 1. Lost lines treated as a known limit

The code compared only the lines of listed characters with the scene. If the model dropped a line of someone who was not in the list, or a later paragraph of a long speech, nobody saw it. The assistant advised leaving this as a known limit, and at first I agreed. Later I saw the weak point:

> The question to me will most likely be: "So do we have to create every minor character, even one who is there for a single shot, just so their lines are not lost?" And they will be right.

So I asked:

> Let's think about whether we can somehow catch this in code, that some lines were dropped. And how can we prevent or fix it?

The assistant tried line numbers on real Gemini answers. We removed shots with lines from them, and the numbers showed all 41 losses; the old check showed 29. Then it misread one of my replies as a "no" and left the numbers out. I asked why we had not added them if they caught everything, and they were built.

Now each scene line has a number, and each shot returns the numbers it covers (`breakdown/sceneLines.ts`, `breakdown/answer.ts`). If a line is in no shot, the model is asked to correct it, and if it is still missing, the user sees a note with the lost text. The test "finds lost action and words of a speaker outside the list, neighbours together" in `apps/server/test/sceneLines.test.ts` guards this.

In one real run Gemini gave the lines of a woman who was not in the list to a listed character. The check caught it, and one correction moved them into the action. A limit remains: a number is the model's own claim, so a changed wording in the line of an unlisted speaker is not noticed.

### 2. A button that could not do what it promised

The assistant put a "create character" button on the board of a scene that was already split. A new character could be added to a single shot by editing it, but the split was finished and would not take the character into account. I asked:

> Why do we need the button for adding a character in this window if we can't even use the character in this scene? Or can we regenerate it? Let us regenerate this scene. Change its description.

The assistant offered options, and I chose a new version of the scene. Its text opens in the form for a new scene, and splitting it makes a separate scene. The old one keeps its takes and approvals. The button stayed, but its dialog now has a hint. The test "opens the text of the scene from its card and splits it as a new scene" in `apps/web/test/newVersion.test.tsx` checks this, and that the old scene is only read.

One more mistake showed up only with the real Gemini: when a correction request failed, the app threw away the shots it already had. Now it keeps them and marks the ones that still have errors.
