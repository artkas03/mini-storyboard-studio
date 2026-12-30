import { readFileSync } from "node:fs";
import { DEFAULT_SETTINGS, type Character } from "@storyboard/shared";
import { describe, expect, it } from "vitest";
import { answerJsonSchema, checkAnswer } from "../src/breakdown/answer.ts";
import type { LlmRequest } from "../src/breakdown/llm.ts";
import {
  buildCorrectionPrompt,
  buildScenePrompt,
  buildSystemPrompt,
} from "../src/breakdown/prompt.ts";
import { runBreakdown } from "../src/breakdown/run.ts";
import { SEED_CHARACTERS } from "../src/db/seed.ts";
import { type AnswerShot, toAnswer, validShots } from "./fixtures/rooftop.ts";

const shot = (source: number[], fields: Partial<AnswerShot> = {}): AnswerShot => ({
  ...validShots()[0]!,
  action: "Something happens",
  ...fields,
  source,
});
const says = (speaker: string, text: string) => ({ line: { speaker, text } });

function check(
  sourceText: string,
  shots: AnswerShot[],
  characters: readonly Character[] = SEED_CHARACTERS,
) {
  const context = { sourceText, characters, settings: DEFAULT_SETTINGS };
  const answer = checkAnswer(toAnswer(shots), context);
  if (!answer.usable) throw new Error(answer.reason);

  return {
    answer,
    missing: answer.sceneIssues.map((issue) => issue.actual),
    shotIssues: answer.shots.map(({ textIssues }) => textIssues.map(({ code }) => code)),
  };
}

const number = (sourceText: string) =>
  buildScenePrompt({ sourceText, characters: SEED_CHARACTERS });

it("numbers the lines that have text and keeps the empty ones", () => {
  expect(number("INT. BAR\r\n\r\n  MAYA: Hi.\n\nRain.")).toBe(
    "Scene:\n\n1| INT. BAR\n\n2| MAYA: Hi.\n\n3| Rain.",
  );
});

it("gives a wrapped sentence one number, but not a name and the speech below it", () => {
  expect(number("MAYA: I wanted to tell you\nmyself.\nNow.\nCLAIRE\nwell, go on")).toBe(
    "Scene:\n\n1| MAYA: I wanted to tell you myself.\n2| Now.\n3| CLAIRE\n4| well, go on",
  );
});

it("does not glue lines of a scene in lower case that start with a name", () => {
  const scene = "maya: hello there.\nwaiter: your wine, madam,\nand your water.\nmaya: thanks.";
  expect(number(scene)).toBe(
    "Scene:\n\n1| maya: hello there.\n2| waiter: your wine, madam, and your water.\n3| maya: thanks.",
  );
});

it("explains the numbers and the words of unlisted speakers to the model", () => {
  const prompt = buildSystemPrompt({ characters: SEED_CHARACTERS, settings: DEFAULT_SETTINGS });

  expect(prompt).toContain('The scene lines are numbered, such as "7| text"');
  expect(prompt).toContain('"source" has the numbers of the lines that the shot shows or speaks.');
  expect(prompt).toContain("Every line is in at least one shot");
  expect(prompt).toContain('"action" says who speaks and quotes the words exactly');
});

describe("line numbers that cannot be read", () => {
  it.each([undefined, null, ["1"], "1"])("do not void the answer: %j", (source) => {
    const shots = [shot([1]), { ...shot([2]), source }] as AnswerShot[];
    expect(check("Rain falls.\nMaya waits.", shots).missing).toEqual(["Maya waits."]);
  });

  it("are still required from the model", () => {
    expect(answerJsonSchema).toMatchObject({
      properties: { shots: { items: { required: expect.arrayContaining(["source"]) } } },
    });
    expect(JSON.stringify(answerJsonSchema)).not.toContain("default");
  });
});

describe("lines that no shot covers", () => {
  const SCENE = `INT. BAR — NIGHT

Maya waits at the counter.
Rain hits the window.

WAITER: Your wine, madam.

MAYA: Thank you.

Claire comes in.`;
  const thanks = shot([5], says("Maya", "Thank you."));

  it("finds lost action and words of a speaker outside the list, neighbours together", () => {
    const { missing, answer } = check(SCENE, [shot([1, 2]), thanks]);

    expect(missing).toEqual([
      "Rain hits the window. WAITER: Your wine, madam.",
      "Claire comes in.",
    ]);
    expect(answer).toMatchObject({ problems: 2, lostWords: 11 });
    expect(answer.sceneIssues[0]).toMatchObject({
      code: "text_missing",
      message: expect.stringContaining("Rain hits the window."),
    });
  });

  it("asks for the line and its numbers", () => {
    const { answer } = check(SCENE, [shot([1, 2, 3, 4]), thanks]);
    expect(buildCorrectionPrompt(answer, SEED_CHARACTERS)).toContain(
      'this part of the scene is in no shot: "Claire comes in.". Speak or show it, and add its line numbers to "source" of that shot.',
    );
  });

  it("shows the user only the start of a long part, and all of it to the model", () => {
    const lost = Array.from({ length: 100 }, (_, i) => `Guest ${i} leaves the bar.`);
    const { answer } = check(["Rain.", ...lost].join("\n"), [shot([1])]);

    expect(answer.sceneIssues).toHaveLength(1);
    expect(answer.sceneIssues[0]!.message.length).toBeLessThan(300);
    expect(answer.sceneIssues[0]!.message).toMatch(/Guest 0 leaves the bar\..*[^ ]…»$/);
    expect(answer.sceneIssues[0]!.actual).toBe(lost.join(" "));
  });

  it("finds later paragraphs of a speech when all of them are dropped", () => {
    const scene = "CLAIRE\nI called you.\n\nI told myself you were asleep.\n\nNobody was left.";
    expect(check(scene, [shot([1, 2], says("Claire", "I called you."))]).missing).toEqual([
      "I told myself you were asleep. Nobody was left.",
    ]);
  });

  it("does not repeat what the dialogue check reports", () => {
    expect(check(SCENE, [shot([2, 3, 4, 6])]).missing).toEqual(["Thank you."]);
  });

  it("does not take a short answer of an unlisted speaker for a listed one's", () => {
    const scene = "MAYA: No.\n\nWAITER: No.";
    expect(check(scene, [shot([1], says("Maya", "No."))]).missing).toEqual(["WAITER: No."]);
  });

  it("tells it apart also when names are in ordinary letters", () => {
    const scene = "Maya: No.\nWaiter: No.";
    expect(check(scene, [shot([1], says("Maya", "No."))]).missing).toEqual(["Waiter: No."]);
  });

  it("accepts a line whose number was forgotten when its words are in a shot", () => {
    const shots = [
      shot([2, 3, 6], { action: 'A waiter says: "Your wine, madam." Rain falls.' }),
      shot([], says("Maya", "Thank you.")),
    ];
    expect(check(SCENE, shots).missing).toEqual([]);
  });

  it("ignores repeated and invented numbers", () => {
    const shots = [shot([2, 3, 3, 4, -1, 0, 2.5, 99]), shot([5, 6, 5], says("Maya", "Thank you."))];
    expect(check(SCENE, shots).answer.problems).toBe(0);
  });

  it.each([[[]], [[0, 99]]])("proves nothing when no number is valid: %j", (source) => {
    expect(check(SCENE, [shot(source, says("Maya", "Thank you."))]).missing).toEqual([]);
  });

  it.each([
    "INT. BAR — NIGHT",
    "Int. Bar",
    "ІНТ. КАВ'ЯРНЯ — РАНОК",
    "LATER",
    "ПІЗНІШЕ.",
    "CUT TO:",
    "Waiter:",
    "WAITER",
    "**WAITER** (O.S.)",
    "Maya",
    "(quietly)",
    "* * *",
  ])("does not need a shot for %s", (line) => {
    expect(check(`Rain.\n${line}\nRain.`, [shot([1, 3])]).missing).toEqual([]);
  });

  it.each(["LATER. The bar is empty.", "GET OUT!", "WAITER: STOP.", "Waiter leaves"])(
    "needs a shot for %s",
    (line) => {
      expect(check(`Rain.\n\n${line}`, [shot([1])]).missing).toEqual([line]);
    },
  );
});

describe("words of an unlisted speaker given to a listed one", () => {
  const SCENE = "MAYA: Hello.\n\nOLENA (quietly)\nThe doors are\nclosing now.\n\nMaya nods.";
  const hello = shot([1], says("Maya", "Hello."));

  it("names the speaker and tells the model to quote them in the action", () => {
    const stolen = shot([2, 3, 4], says("Maya", "The doors are closing now."));
    const { answer, shotIssues } = check(SCENE, [hello, stolen]);

    expect(shotIssues).toEqual([[], ["wrong_speaker"]]);
    expect(answer.shots[1]!.textIssues[0]!.message).toBe(
      "У сцені цю репліку каже OLENA, а такого персонажа немає у списку",
    );
    expect(buildCorrectionPrompt(answer, SEED_CHARACTERS)).toContain(
      'spoken by "OLENA" in the scene, who is not in the list. Take it out of "line" and quote it in "action".',
    );
  });

  it("does not hide that the listed speaker's own words are lost", () => {
    const stolen = shot([1, 2, 3, 4], says("Maya", "The doors are closing now."));
    expect(check(SCENE, [stolen]).missing).toEqual(["Hello."]);
  });

  it("does not take action after the speech for speech", () => {
    const narrated = shot([2, 3, 4], says("Maya", "Maya nods."));
    expect(check(SCENE, [hello, narrated]).shotIssues[1]).toEqual(["text_changed"]);
  });
});

describe.each([
  ["Maya", "Waiter", "Claire"],
  ["maya", "waiter", "claire"],
])("a scene without empty lines and capitals: %s, %s, %s", (maya, waiter, claire) => {
  const SCENE = `${maya}: Hello there.\n${waiter}: Your wine, madam.\n${claire}: Good night.`;
  const hello = shot([1], says("Maya", "Hello there."));
  const night = shot([3], says("Claire", "Good night."));

  it("accepts a correct answer", () => {
    const quoted = shot([2], { action: 'A waiter says "Your wine, madam."' });
    expect(check(SCENE, [hello, quoted, night]).answer.problems).toBe(0);
  });

  it("finds the lost words of the unlisted speaker", () => {
    expect(check(SCENE, [hello, night]).missing).toEqual([`${waiter}: Your wine, madam.`]);
  });

  it.each(["Maya", "Claire"])("does not let %s say them", (thief) => {
    const { shotIssues, answer } = check(SCENE, [
      hello,
      shot([2], says(thief, "Your wine, madam.")),
      night,
    ]);
    expect(shotIssues).toEqual([[], ["wrong_speaker"], []]);
    expect(answer.shots[1]!.textIssues[0]!.limit).toBe(waiter);
    expect(answer.problems).toBe(1);
  });

  it("does not let Maya say them in two shots either", () => {
    const stolen = ["Your wine,", "madam."].map((text) => shot([2], says("Maya", text)));
    expect(check(SCENE, [hello, ...stolen, night]).shotIssues).toEqual([
      [],
      ["wrong_speaker"],
      ["wrong_speaker"],
      [],
    ]);
  });

  it("still finds lost words of listed speakers", () => {
    expect(check(SCENE, [shot([1, 2, 3])]).missing).toEqual(["Hello there.", "Good night."]);
  });
});

describe("a colon in the character's own words", () => {
  it.each(["Note: I never lie.", "One thing: I never lie."])("%s", (own) => {
    const scene = `Maya: Listen.\n${own}\nClaire: Fine.`;
    const fine = shot([3], says("Claire", "Fine."));

    const together = shot([1, 2], says("Maya", `Listen. ${own}`));
    expect(check(scene, [together, fine]).answer.problems).toBe(0);

    const apart = [shot([1], says("Maya", "Listen.")), shot([2], says("Maya", own))];
    expect(check(scene, [...apart, fine]).answer.problems).toBe(0);
  });

  it("may be split across shots at any place", () => {
    const words = "Two things. Note: bring wine and bread and salt.".split(" ");
    const scene = "Maya: Two things.\nNote: bring wine and bread and salt.\nClaire: Good night.";
    const night = shot([3], says("Claire", "Good night."));

    for (let cut = 1; cut < words.length; cut++) {
      const parts = [words.slice(0, cut), words.slice(cut)];
      const maya = parts.map((part) => shot([1, 2], says("Maya", part.join(" "))));
      expect(check(scene, [...maya, night]).answer.problems).toBe(0);
    }
  });

  it("does not make a stranger when listed names are in capitals", () => {
    const scene = "MAYA: Listen.\nNote: I never lie.";
    expect(check(scene, [shot([1, 2], says("Maya", "Listen."))]).missing).toEqual([
      "Note: I never lie.",
    ]);
  });
});

it("asks for the missing line, keeps the better answer and never stores the numbers", async () => {
  const sourceText = "MAYA: Hello.\n\nRain falls on the tables.";
  const hello = shot([1], says("Maya", "Hello."));
  const replies = [[hello], [hello, shot([2], { action: "Rain" })]].map(toAnswer);
  const requests: LlmRequest[] = [];
  const llm = {
    async generate(request: LlmRequest) {
      requests.push(request);
      return replies[requests.length - 1]!;
    },
  };

  const context = {
    sourceText,
    characters: SEED_CHARACTERS,
    settings: DEFAULT_SETTINGS,
    model: "main",
    reserveModel: null,
  };
  const { answer } = await runBreakdown(llm, context, new AbortController().signal, () => {});

  expect(requests).toHaveLength(2);
  expect(requests[1]!.messages.at(-1)!.text).toContain(
    'this part of the scene is in no shot: "Rain falls on the tables."',
  );
  expect(answer).toMatchObject({ problems: 0, lostWords: 0 });
  expect(answer!.shots[1]!.draft).not.toHaveProperty("source");
});

interface Recorded {
  name: string;
  /** Null for the seed characters. */
  characters: Character[] | null;
  text: string;
  shots: AnswerShot[];
}

/**
 * First answers of gemini-3.6-flash to numbered scenes. Only the numbers of the assignment
 * scene were changed: it was recorded when every wrapped line had its own.
 */
const RECORDED: Recorded[] = JSON.parse(
  readFileSync(new URL("./fixtures/recordedAnswers.json", import.meta.url), "utf8"),
);

describe("recorded answers of Gemini", () => {
  const checkRecorded = ({ text, characters }: Recorded, shots: AnswerShot[]) =>
    check(text, shots, characters ?? undefined);

  it.each(RECORDED)("have no false missing lines: $name", (recorded) => {
    // The model really lost this word.
    const lost = recorded.name === "shout" ? ["NOW"] : [];
    expect(checkRecorded(recorded, recorded.shots).missing).toEqual(lost);
  });

  it.each(RECORDED)("lose a shot not unnoticed: $name", (recorded) => {
    const { shots } = recorded;
    const before = checkRecorded(recorded, shots).answer.lostWords;

    shots.forEach((removed, i) => {
      const rest = shots.toSpliced(i, 1);
      // A heading, or a line that another shot covers as well, is no loss.
      const others = new Set(rest.flatMap(({ source }) => source ?? []));
      if (!removed.line && removed.source?.every((n) => others.has(n) || n === 1)) return;

      expect(checkRecorded(recorded, rest).answer.lostWords).toBeGreaterThan(before);
    });
  });
});
