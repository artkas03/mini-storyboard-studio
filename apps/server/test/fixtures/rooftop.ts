/** The scene from the assignment, verbatim. */
export const ROOFTOP_SCENE = `INT. ROOFTOP RESTAURANT — EVENING

MAYA (28, red silk dress) waits at a corner table, city lights behind her.
She checks her phone. No messages.

CLAIRE (30, grey suit) arrives, out of breath, and sits without asking.

CLAIRE: You weren't supposed to find out like this. I wanted to tell you
myself, before the board meeting, before anyone from the family could twist
it into something it isn't, because I know how it looks and I know what
you think of me right now.

MAYA: Then tell me. Now.

A WAITER sets down two glasses of wine. Neither of them touches it.

Claire slides a folded document across the table. Maya reads it. Her hand
shakes.

LATER. The restaurant is empty, it is dark outside. Maya, now wrapped in
Claire's grey jacket, stands at the railing. Claire joins her.

CLAIRE: I'm not leaving you alone with this.

Maya doesn't answer. She takes Claire's hand.
`;

export interface AnswerShot {
  duration: number;
  characters: string[];
  action: string;
  line: { speaker: string; text: string } | null;
  location: string;
  timeOfDay: string;
  outfits: { character: string; outfit: string }[];
  source?: number[];
}

/** Claims every line of any test scene, so that only tests about lost lines have to care. */
const ALL_LINES = Array.from({ length: 100 }, (_, i) => i + 1);

const maya = { character: "maya", outfit: "red silk slip dress" };
const claire = { character: "claire", outfit: "grey suit, white shirt" };
const evening = { location: "Rooftop restaurant, corner table", timeOfDay: "evening" };
const night = { location: "Rooftop restaurant, railing", timeOfDay: "night" };
const claireSays = (text: string): AnswerShot => ({
  duration: 6,
  characters: ["maya", "claire"],
  action: "Claire speaks to Maya",
  line: { speaker: "claire", text },
  ...evening,
  outfits: [maya, claire],
});

/** A correct breakdown, written by hand. Returns a fresh copy that a test may break. */
export function validShots(): AnswerShot[] {
  return structuredClone([
    {
      duration: 4,
      characters: ["maya"],
      action: "Maya waits and checks her phone",
      line: null,
      ...evening,
      outfits: [maya],
    },
    {
      duration: 3,
      characters: ["maya", "claire"],
      action: "Claire arrives and sits",
      line: null,
      ...evening,
      outfits: [maya, claire],
    },
    claireSays("You weren't supposed to find out like this. I wanted to tell you myself,"),
    claireSays("before the board meeting, before anyone from the family"),
    claireSays("could twist it into something it isn't, because I know how it looks"),
    claireSays("and I know what you think of me right now."),
    {
      duration: 3,
      characters: ["maya"],
      action: "Maya looks straight at Claire",
      line: { speaker: "maya", text: "Then tell me. Now." },
      ...evening,
      outfits: [maya],
    },
    {
      duration: 3,
      characters: ["maya", "claire"],
      action: "A waiter sets down two glasses of wine",
      line: null,
      ...evening,
      outfits: [maya, claire],
    },
    {
      duration: 5,
      characters: ["maya", "claire"],
      action: "Maya reads the document, her hand shakes",
      line: null,
      ...evening,
      outfits: [maya, claire],
    },
    {
      duration: 4,
      characters: ["maya", "claire"],
      action: "Claire joins Maya at the railing",
      line: { speaker: "claire", text: "I'm not leaving you alone with this." },
      ...night,
      outfits: [
        { character: "maya", outfit: "red silk slip dress, Claire's grey jacket" },
        { character: "claire", outfit: "white shirt, grey trousers" },
      ],
    },
    {
      duration: 3,
      characters: ["maya", "claire"],
      action: "Maya takes Claire's hand",
      line: null,
      ...night,
      outfits: [],
    },
  ]);
}

export const toAnswer = (shots: AnswerShot[]) =>
  JSON.stringify({ shots: shots.map((shot) => ({ source: ALL_LINES, ...shot })) });
