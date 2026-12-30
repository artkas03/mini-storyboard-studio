import { describe, expect, it } from "vitest";
import {
  type Character,
  checkDialogue,
  checkShot,
  countWords,
  DEFAULT_SETTINGS,
  maxWords,
  parseDialogue,
  type ShotLine,
} from "../src/index.ts";

const CHARACTERS: Character[] = [
  { id: "maya", name: "Maya", look: "", outfit: "" },
  { id: "claire", name: "Claire", look: "", outfit: "" },
];
const IDS = ["maya", "claire"];
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const claire = (text: string): ShotLine => ({ speaker: "claire", text });
const maya = (text: string): ShotLine => ({ speaker: "maya", text });

describe("words", () => {
  it("counts apostrophes and hyphens as part of a word and dashes as separators", () => {
    expect(countWords("You weren't well-known — were you?")).toBe(5);
    expect(countWords("wait...no—stop")).toBe(3);
    expect(countWords(" … — ! ")).toBe(0);
  });

  it("rounds the limit down without floating point loss", () => {
    expect(maxWords(6, 2.5)).toBe(15);
    expect(maxWords(3, 2.5)).toBe(7);
    expect(maxWords(3, 1.1)).toBe(3);
    expect(maxWords(4.1, 10)).toBe(41);
  });
});

describe("checkShot", () => {
  const codes = (shot: Partial<Parameters<typeof checkShot>[0]>) =>
    checkShot(
      { duration: 6, characters: ["maya"], line: null, ...shot },
      DEFAULT_SETTINGS,
      IDS,
    ).map((i) => i.code);

  it.each([
    [1.9, ["duration_out_of_range"]],
    [2, []],
    [6, []],
    [6.1, ["duration_out_of_range"]],
  ])("duration %s", (duration, expected) => expect(codes({ duration })).toEqual(expected));

  it.each([
    [15, []],
    [16, ["line_too_long"]],
  ])("a line of %s words in 6 s", (n, expected) =>
    expect(codes({ line: maya(words(n)) })).toEqual(expected),
  );

  it("rejects an unlisted character and speaker, once per name", () => {
    expect(codes({ characters: ["maya", "waiter"] })).toEqual(["unknown_character"]);
    expect(codes({ characters: ["waiter"], line: { speaker: "waiter", text: "Hi" } })).toEqual([
      "unknown_character",
    ]);
  });

  it("uses the given limits", () => {
    const limits = { minShotDurationSec: 1, maxShotDurationSec: 10, wordsPerSecond: 1 };
    const shot = { duration: 10, characters: [], line: maya(words(11)) };
    expect(checkShot(shot, limits, IDS)).toMatchObject([
      { code: "line_too_long", actual: 11, limit: 10 },
    ]);
  });
});

it("writes fractions with a comma for the user and with a dot for the model", () => {
  const limits = { minShotDurationSec: 1.5, maxShotDurationSec: 6.5, wordsPerSecond: 2 };
  const check = (duration: number) =>
    checkShot({ duration, characters: ["maya"], line: maya(words(9)) }, limits, ["maya"]);

  expect(check(0.5)).toMatchObject([
    {
      message: "Тривалість 0,5 с, а має бути від 1,5 до 6,5 с",
      actual: 0.5,
      limit: "1.5-6.5",
    },
    { message: "Репліка задовга: 9 / 1 слів для 0,5 с" },
  ]);
});

describe("parseDialogue", () => {
  it("joins wrapped lines, skips parentheticals, unlisted speakers and action", () => {
    const scene = [
      "Maya waits.",
      "",
      "CLAIRE (O.S.): One (whispering) two,",
      "three.",
      "",
      "WAITER: Wine?",
      "MAYA",
      "Four.",
      "",
      "Claire leaves.",
    ].join("\n");
    expect(parseDialogue(scene, CHARACTERS)).toEqual([
      { speaker: "claire", paragraphs: ["One two, three."] },
      { speaker: "maya", paragraphs: ["Four.", "Claire leaves."] },
    ]);
  });

  it("keeps a speech whole when its own text contains a colon", () => {
    expect(parseDialogue("CLAIRE: I know\none thing: you lied.", CHARACTERS)).toEqual([
      { speaker: "claire", paragraphs: ["I know one thing: you lied."] },
    ]);
  });

  it.each([
    ["two marks", "CLAIRE (O.S.) (CONT'D)\nOne two."],
    ["two marks and a colon", "CLAIRE (O.S.) (CONT'D): One two."],
    ["an empty line after the name", "CLAIRE\n\nOne two."],
    ["a mark and an empty line", "CLAIRE (V.O.)\n\n(quietly)\nOne two."],
    ["a bold name", "**CLAIRE**\nOne two."],
    ["a bold name with a mark", "**CLAIRE (O.S.)**\nOne two."],
    ["a bold name and colon", "**CLAIRE:** One two."],
    ["a colon after a bold name", "**CLAIRE** (O.S.): One two."],
  ])("understands %s", (_format, scene) => {
    expect(parseDialogue(scene, CHARACTERS)).toEqual([
      { speaker: "claire", paragraphs: ["One two."] },
    ]);
  });

  it.each([
    ["a paragraph with the speaker's name", "Claire's hand shakes."],
    ["an unlisted speaker", "WAITER\nWine?"],
    ["a scene heading", "INT. ROOFTOP — NIGHT"],
  ])("ends a speech at %s", (_what, next) => {
    expect(parseDialogue(`CLAIRE: One.\n\n${next}\n\nRain.`, CHARACTERS)).toEqual([
      { speaker: "claire", paragraphs: ["One."] },
    ]);
  });
});

describe("names of any characters", () => {
  const list = (...names: string[]): Character[] =>
    names.map((name, i) => ({ id: `id${i}`, name, look: "", outfit: "" }));

  it.each([
    ["several words", "Old Mr. Smith", "OLD MR. SMITH"],
    ["Ukrainian letters", "Їжак Ґалаґан", "ЇЖАК ҐАЛАҐАН"],
    ["a hyphen and a digit", "Анна-Марія 2", "АННА-МАРІЯ 2"],
    ["another apostrophe", "Мар'яна", "МАР’ЯНА"],
    ["a letter apostrophe in the list", "Марʼяна", "МАР'ЯНА"],
    ["split accents", "Йосип", "ЙОСИП".normalize("NFD")],
    ["other spaces", "Anna  Maria ", "ANNA MARIA"],
  ])("recognises %s", (_what, name, cue) => {
    const speeches = [{ speaker: "id0", paragraphs: ["One."] }];
    expect(parseDialogue(`${cue}: One.`, list(name))).toEqual(speeches);
    expect(parseDialogue(`${cue} (O.S.)\nOne.`, list(name))).toEqual(speeches);
  });

  it("tells a name from a longer one that contains it, in any order", () => {
    const scene = "ANNA: One.\n\nANNA MARIA\nTwo.\n\nMARIA: Three.";
    for (const names of [
      ["Anna", "Anna Maria", "Maria"],
      ["Maria", "Anna Maria", "Anna"],
    ]) {
      const characters = list(...names);
      const speakers = parseDialogue(scene, characters).map(
        ({ speaker }) => characters.find((c) => c.id === speaker)?.name,
      );
      expect(speakers).toEqual(["Anna", "Anna Maria", "Maria"]);
    }
  });

  it("lets a character mention a longer name that contains their own", () => {
    const paragraphs = (next: string) =>
      parseDialogue(`ANNA: One.\n\n${next}`, list("Anna", "Anna Maria"))[0]?.paragraphs;
    expect(paragraphs("Wait, Anna Maria.")).toEqual(["One.", "Wait, Anna Maria."]);
    expect(paragraphs("Anna looks at Anna Maria.")).toEqual(["One."]);
  });
});

describe("checkDialogue", () => {
  const SCENE = "Rain.\n\nCLAIRE: One two three four, five six.\n\nMAYA: Then tell me. Now.";
  const check = (...lines: (ShotLine | null)[]) => {
    const { shotIssues, sceneIssues } = checkDialogue(SCENE, lines, CHARACTERS);
    return { shots: shotIssues.map((x) => x.map((i) => i.code)), scene: sceneIssues };
  };

  it("accepts a speech split at a pause, ignoring punctuation and case", () => {
    expect(
      check(null, claire("one two three four"), claire("Five six!"), maya("Then tell me. Now.")),
    ).toEqual({ shots: [[], [], [], []], scene: [] });
  });

  it("reports a lost fragment for the scene", () => {
    const result = check(claire("One two three"), claire("six"), maya("Then tell me. Now."));
    expect(result.shots).toEqual([[], [], []]);
    expect(result.scene).toMatchObject([{ code: "text_missing", actual: "four, five" }]);
  });

  it("reports a changed word on its shot with the original text", () => {
    const { shotIssues, sceneIssues } = checkDialogue(
      SCENE,
      [claire("One two three four"), claire("five seven"), maya("Then tell me. Now.")],
      CHARACTERS,
    );
    expect(shotIssues[1]).toMatchObject([{ code: "text_changed", limit: "five six." }]);
    expect(sceneIssues).toEqual([]);
  });

  it("reports words swapped inside a line", () => {
    expect(check(claire("One three two four five six"), maya("Then tell me. Now.")).shots).toEqual([
      ["text_changed"],
      [],
    ]);
  });

  it("reports swapped and repeated lines", () => {
    expect(
      check(claire("four five six"), claire("One two three"), maya("Then tell me. Now.")),
    ).toEqual({
      shots: [[], ["text_out_of_order"], []],
      scene: [],
    });
    expect(
      check(claire("One two three four five six"), claire("five six"), maya("Then tell me. Now."))
        .shots,
    ).toEqual([[], ["text_out_of_order"], []]);
  });

  it("does not let one line run across two speeches", () => {
    expect(check(claire("One two three four five six then tell me now")).shots).toEqual([
      ["text_changed"],
    ]);
  });

  it("reports lines given to the wrong character, naming the right one", () => {
    const { shotIssues, sceneIssues } = checkDialogue(
      SCENE,
      [maya("One two three four, five six."), claire("Then tell me. Now.")],
      CHARACTERS,
    );
    expect(shotIssues).toMatchObject([
      [{ code: "wrong_speaker", limit: "claire" }],
      [{ code: "wrong_speaker", limit: "maya" }],
    ]);
    expect(sceneIssues).toEqual([]);
  });

  it("finds the right speech when two characters say the same words", () => {
    const scene = "CLAIRE: Now.\n\nMAYA: Now.";
    const { shotIssues, sceneIssues } = checkDialogue(
      scene,
      [claire("Now."), maya("Now.")],
      CHARACTERS,
    );
    expect(shotIssues).toEqual([[], []]);
    expect(sceneIssues).toEqual([]);
  });

  it("shows only the start of a long lost speech, but keeps all of it for the model", () => {
    const words = Array.from({ length: 100 }, (_, i) => `word${i}`).join(" ");
    const [issue] = checkDialogue(`CLAIRE: ${words}.`, [], CHARACTERS).sceneIssues;

    expect(issue?.message.length).toBeLessThan(300);
    expect(issue?.message).toMatch(/word0 word1 .*word\d+…»$/);
    expect(issue?.actual).toBe(`${words}.`);
  });

  it("accepts a wordless line but not in place of words", () => {
    const scene = "CLAIRE: One two.\n\nMAYA: ...";
    const lost = checkDialogue(scene, [claire("..."), maya("...")], CHARACTERS);
    expect(checkDialogue(scene, [claire("One two."), maya("...")], CHARACTERS)).toEqual({
      shotIssues: [[], []],
      sceneIssues: [],
      sceneWarnings: [],
      lostWords: 0,
      checkedSpeech: "One two.",
    });
    expect(lost.sceneIssues).toMatchObject([{ code: "text_missing", actual: "One two." }]);
  });

  it("looks for a line in the speaker's own speeches first", () => {
    const { shotIssues, sceneIssues } = checkDialogue(
      "CLAIRE: Now.\n\nMAYA: Now.",
      [maya("Now.")],
      CHARACTERS,
    );
    expect(shotIssues).toEqual([[]]);
    expect(sceneIssues).toMatchObject([{ code: "text_missing", actual: "Now." }]);
  });

  it("does not compare the speaker of a wordless line", () => {
    const lines = [claire("One two three four five six"), claire("..."), maya("Then tell me. Now.")];
    expect(check(...lines)).toEqual({ shots: [[], [], []], scene: [] });
  });

  it("prefers certain speech to the same word in possible action", () => {
    const { shotIssues, sceneIssues } = checkDialogue(
      "MAYA: One.\n\nRain falls now.\n\nMAYA (CONT'D): Now.",
      [maya("One."), maya("Now.")],
      CHARACTERS,
    );
    expect(shotIssues).toEqual([[], []]);
    expect(sceneIssues).toEqual([]);
  });

  it("does not take action for speech when it starts with the words of a later line", () => {
    const scene = "MAYA: One.\n\nNo one moves.\n\nMAYA: No.\n\nCLAIRE: Two.";
    const { shotIssues, sceneIssues } = checkDialogue(
      scene,
      [maya("One."), maya("No."), claire("Two.")],
      CHARACTERS,
    );
    expect(shotIssues).toEqual([[], [], []]);
    expect(sceneIssues).toEqual([]);
  });

  it("accepts a continued speech followed by the same words under a new cue", () => {
    const { shotIssues, sceneIssues } = checkDialogue(
      "MAYA: Wait.\n\nNo.\n\nMAYA: No.",
      [maya("Wait."), maya("No."), maya("No.")],
      CHARACTERS,
    );
    expect(shotIssues).toEqual([[], [], []]);
    expect(sceneIssues).toEqual([]);
  });

  it("follows a continued paragraph even when a later speech has the same words", () => {
    const scene = "MAYA: One.\n\nNo, I will not.\n\nCLAIRE: Two.\n\nMAYA: No.";
    const { shotIssues, sceneIssues } = checkDialogue(
      scene,
      [maya("One."), maya("No,"), maya("I will not."), claire("Two."), maya("No.")],
      CHARACTERS,
    );
    expect(shotIssues.flat()).toEqual([]);
    expect(sceneIssues).toEqual([]);
  });

  describe("a line in capitals right under a speech", () => {
    const run = (scene: string, ...lines: ShotLine[]) => {
      const { shotIssues, sceneIssues } = checkDialogue(scene, lines, CHARACTERS);
      return [...shotIssues.flat(), ...sceneIssues].map((i) => i.code);
    };

    it("may be an unlisted speaker, whose words nobody has to say", () => {
      const scene = "MAYA: One two.\nWAITER\nWine?\n\nCLAIRE: Three.";
      expect(run(scene, maya("One two."), claire("Three."))).toEqual([]);
      expect(run(scene, maya("One"), claire("Three."))).toEqual(["text_missing"]);
    });

    it("may be a shouted word of the same speech", () => {
      const scene = "MAYA: I said\nNO\nand left.\n\nCLAIRE: Three.";
      expect(run(scene, maya("I said NO and left."), claire("Three."))).toEqual([]);
      expect(run(scene, maya("I said"), maya("and left."), claire("Three."))).toEqual([
        "text_missing",
      ]);
    });

    it.each([
      ["in the middle of a sentence", "I said\nNO\nand left you there."],
      ["before a new sentence", "I said\nNO\nThen I left."],
      ["after a full sentence, going on in lower case", "I said.\nNO\nand left."],
      ["at the end of the speech", "I said.\nNO"],
    ])("is not lost silently %s", (_where, speech) => {
      const scene = `MAYA: ${speech}\n\nCLAIRE: Three.`;
      expect(run(scene, maya(speech), claire("Three."))).toEqual([]);
      expect(run(scene, maya("I said"), claire("Three."))).toEqual(["text_missing"]);
    });

    it.each(["One two…", 'One "two."', "One two?"])("may be a speaker after %j", (speech) => {
      const scene = `MAYA: ${speech}\nWAITER\n(politely)\nWine?\n\nCLAIRE: Three.`;
      expect(run(scene, maya("One two"), claire("Three."))).toEqual([]);
    });

    it("is certain speech when the speech starts with it", () => {
      expect(run("MAYA\nNO\nI said.\n\nCLAIRE: Three.", claire("Three."))).toEqual([
        "text_missing",
      ]);
    });
  });

  describe("a speech of several paragraphs", () => {
    const LONG = "CLAIRE: One two.\n\nThree four.\n\nFive six.\n\nMAYA: Seven.";
    const run = (...lines: ShotLine[]) => {
      const { shotIssues, sceneIssues } = checkDialogue(LONG, lines, CHARACTERS);
      return { shots: shotIssues.flat().map((i) => i.code), lost: sceneIssues.map((i) => i.actual) };
    };

    it("accepts them in separate shots or in one", () => {
      const clean = { shots: [], lost: [] };
      expect(
        run(claire("One two."), claire("Three four."), claire("Five six."), maya("Seven.")),
      ).toEqual(clean);
      expect(run(claire("One two. Three four. Five six."), maya("Seven."))).toEqual(clean);
    });

    it("does not require paragraphs after the last one used: they may be action", () => {
      expect(run(claire("One two."), maya("Seven."))).toEqual({ shots: [], lost: [] });
    });

    it("reports words lost before or inside the last paragraph used", () => {
      expect(run(claire("One two."), claire("Five six."), maya("Seven.")).lost).toEqual([
        "Three four.",
      ]);
      expect(run(claire("One two."), claire("Three"), maya("Seven.")).lost).toEqual(["four."]);
    });

    it("still ties a changed line to its text across unused paragraphs", () => {
      const { shotIssues, sceneIssues } = checkDialogue(
        LONG,
        [claire("One two."), maya("Eight.")],
        CHARACTERS,
      );
      expect(shotIssues[1]).toMatchObject([{ code: "text_changed", limit: "Seven." }]);
      expect(sceneIssues).toEqual([]);
    });
  });

  it("counts lost words but not changed ones", () => {
    const lost = (...lines: ShotLine[]) => checkDialogue(SCENE, lines, CHARACTERS).lostWords;
    expect(lost(claire("One two three four five six"), maya("Then tell me. Now."))).toBe(0);
    expect(lost(claire("One two three four five seven"), maya("Then tell me. Now."))).toBe(0);
    expect(lost(claire("Hi"), maya("Then tell me. Now."))).toBe(5);
    expect(lost()).toBe(10);
  });

  it("without cues checks only that the words come from the scene", () => {
    const { shotIssues, sceneIssues } = checkDialogue(
      'Maya says "leave me" and turns away.',
      [maya("Leave me"), maya("Go away")],
      CHARACTERS,
    );
    expect(shotIssues.map((x) => x.map((i) => i.code))).toEqual([[], ["text_changed"]]);
    expect(sceneIssues).toEqual([]);
  });

  describe("the warning that lines were not fully checked", () => {
    const warnings = (scene: string, ...lines: (ShotLine | null)[]) =>
      checkDialogue(scene, lines, CHARACTERS).sceneWarnings.map((i) => i.code);

    it.each(["Claire\nOne two.", "CLAIRE — One two."])("appears for %j", (scene) => {
      expect(warnings(scene, null, claire("One two."))).toEqual(["text_not_checked"]);
    });

    it("does not appear when a speech is found or no shot has a line", () => {
      expect(warnings(SCENE, claire("One two"))).toEqual([]);
      expect(warnings("CLAIRE — One two.", null, null)).toEqual([]);
    });
  });
});
