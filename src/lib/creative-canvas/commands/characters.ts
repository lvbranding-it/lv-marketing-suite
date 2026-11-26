import { compose, line, text } from "./builders";
import { ASPECT_INPUT, type CommandDefinition, type CommandValues } from "./types";

/**
 * Character reference sheets.
 *
 * A video model keeps a character recognisable from one shot to the next only
 * if every frame starts from the same face, hair and wardrobe. A sheet is where
 * that look is fixed: one image with the character from every angle, their
 * expressions, wardrobe and palette. It lands as a Character card, so frames
 * generated from it and the Animate shot writer both hold the character to it.
 *
 * The sheet is the one picture Canvas makes as panels on purpose. The server
 * recognises this command and swaps its one-picture rule for a sheet rule
 * (`creative-canvas/context.ts`), so the trigger below must not change.
 */

export const CHARACTER_SHEET_TRIGGER = "charactersheet";

/** What each approach asks of the sheet: who the person is for, and which panels show it. */
export const CHARACTER_SHEET_APPROACHES = {
  storyboard: {
    label: "Storyboard · story character",
    purpose: "a story character for commercials or social content, designed to stay identical across every shot",
    panels: "a full-body turnaround in one row at the same scale (front, three-quarter, side, back); head studies (front, three-quarter, profile, low angle); three expressions that suit their personality; a wardrobe and props breakdown with each garment and prop shown on its own; a colour palette strip of skin, hair, clothing and accent swatches; one cinematic close-up in the story's lighting",
  },
  ugc: {
    label: "UGC product · creator",
    purpose: "a relatable everyday creator who films product videos on a phone",
    panels: "full body front and three-quarter in their everyday outfit; a selfie-angle head and shoulders at arm's length; holding a product toward the camera; three natural talking-to-camera expressions (excited, explaining, laughing); a medium shot seated at home in window light; an outfit and accessories breakdown; a colour palette strip. Natural skin texture, minimal makeup, casual and believable, nothing glamorous or staged",
  },
  commercial: {
    label: "Commercial ad · talent",
    purpose: "polished talent for a premium commercial, styled for the campaign",
    panels: "a hero portrait in soft beauty lighting; full body front, three-quarter and side in the campaign wardrobe; a hands and product-interaction close-up; head studies (front, three-quarter, profile); three on-brand expressions (confident, warm smile, aspirational); a wardrobe, grooming and accessories breakdown; a palette strip drawn from the brand colours. Clean studio backdrop, premium and true to life",
  },
} as const;

export type CharacterSheetApproach = keyof typeof CHARACTER_SHEET_APPROACHES;

const STYLES = {
  photoreal: "Photographic realism: studio reference photography, true-to-life skin and fabric.",
  cinematic: "Cinematic realism: filmic colour and lighting, like concept art for a live-action production.",
  illustrated: "Clean illustrated character design: consistent line work and flat-shaded colour.",
  "3d": "Stylised 3D animated character: consistent materials and a soft studio render.",
} as const;

/** Trimmed to `max` characters, without a closing full stop (the template adds its own). */
const clip = (value: unknown, max: number) => text(value).slice(0, max).replace(/[.\s]+$/, "");

export const approachOf = (values: CommandValues): CharacterSheetApproach =>
  values.approach === "ugc" || values.approach === "commercial" ? values.approach : "storyboard";

/** What the Character card carries for the shot writer: who they are, what they wear, how they sound. */
export const characterNotes = (values: CommandValues) => compose(
  clip(values.description, 600),
  line("Wardrobe and props", clip(values.wardrobe, 300)),
  line("Voice and personality", clip(values.voice, 200)),
);

export const CHARACTER_COMMANDS: CommandDefinition[] = [
  {
    id: CHARACTER_SHEET_TRIGGER,
    trigger: CHARACTER_SHEET_TRIGGER,
    aliases: ["character", "referencesheet", "modelsheet", "turnaround", "castingsheet", "charactersheets"],
    category: "brand",
    name: "Character sheet",
    description: "A reference sheet that fixes a character's look for storyboards, UGC or commercials, and lands as a Character card.",
    selection: {
      types: ["image", "reference", "generation", "character"], min: 0, max: 2,
      label: "Optional: a picture to base the character on",
      roles: ["Base picture (optional)", "Second angle (optional)"],
    },
    inputs: [
      {
        key: "approach", label: "Made for", type: "select", required: true, defaultValue: "storyboard",
        options: (Object.keys(CHARACTER_SHEET_APPROACHES) as CharacterSheetApproach[]).map((value) => ({ value, label: CHARACTER_SHEET_APPROACHES[value].label })),
        help: "Matches the Animate approaches, so the sheet shows what that kind of video needs.",
      },
      { key: "name", label: "Character name", type: "text", required: true, placeholder: "Kaia Vire" },
      {
        key: "description", label: "Who they are", type: "textarea", required: true,
        placeholder: "Age range, build, face and hair, the look, what makes them recognisable…",
      },
      { key: "wardrobe", label: "Wardrobe and props", type: "textarea", placeholder: "Techwear jacket with fibre-optic lines, cargo pants, combat boots, a glowing data core…" },
      {
        key: "voice", label: "Voice and personality", type: "text", placeholder: "Quiet, direct, slightly raspy; guarded but loyal",
        help: "Kept on the card for the video shot writer, and it shapes the expressions on the sheet.",
      },
      {
        key: "style", label: "Style", type: "select", defaultValue: "photoreal",
        options: [
          { value: "photoreal", label: "Photographic" }, { value: "cinematic", label: "Cinematic realism" },
          { value: "illustrated", label: "Illustrated" }, { value: "3d", label: "3D animated" },
        ],
      },
      { ...ASPECT_INPUT, defaultValue: "landscape", help: "Landscape fits a full turnaround best." },
    ],
    operation: "generate_image",
    providers: ["auto", "openai"],
    output: "image",
    placement: "beside_source",
    cost: "medium",
    confirm: true,
    safety: "standard",
    // Invented characters need no consent; a picture of a real person does.
    likenessFromSelection: true,
    status: "live",
    result: {
      nodeType: "character",
      title: (values) => clip(values.name, 80) || "Character",
      body: characterNotes,
    },
    instruction: (values, context) => {
      const approach = CHARACTER_SHEET_APPROACHES[approachOf(values)];
      const style = STYLES[values.style as keyof typeof STYLES] ?? STYLES.photoreal;
      return compose(
        `Character reference sheet for "${clip(values.name, 80)}": ${approach.purpose}.`,
        `Who they are: ${clip(values.description, 600)}.`,
        line("Wardrobe and props", clip(values.wardrobe, 300)),
        line("Personality, for the expressions", clip(values.voice, 200)),
        `Panels: ${approach.panels}.`,
        style,
        "If a picture is supplied, it shows who the character is: keep that face, hair and identity exactly in every panel, never beautified or reshaped, and use it as identity reference only; restage the poses, wardrobe and background for the sheet.",
        "Do not infer ethnicity, health, religion or similar traits from a picture; show only what is described or visible.",
        context.brandName && approachOf(values) === "commercial" ? `Campaign: ${context.brandName}.` : "",
      );
    },
  },
];
