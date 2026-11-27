import { COMMANDS, commandRuns } from "./catalog";
import type { CommandContext, CommandDefinition, CommandFramePlan, CommandSafety, CommandValues } from "./types";
import type { CreativeAspect, CreativeNodeType, CreativeOperation } from "../types";
import { pictureRole, type PictureRole } from "../../../../supabase/functions/_shared/creative-canvas/frame-plan.ts";

/**
 * Looking a command up, deciding whether it may run, and turning a filled-in
 * panel into a generation request.
 *
 * Everything here is pure. The canvas hands in a plain description of what is
 * selected and gets back either a list of reasons it cannot run or a request
 * ready to send — so the rules are testable without a browser, and the same
 * rules govern the palette, the panel and the button.
 */

/** At most four pictures travel with a request; the gateway rejects more. */
export const MAX_COMMAND_REFERENCES = 4;

export interface CommandSelectionItem {
  id: string;
  nodeType: CreativeNodeType;
  title: string;
  text: string;
  assetId?: string;
  /** A signed link to the picture, for the panel's thumbnails and the frame planner. */
  imageUrl?: string;
  includeInContext: boolean;
}

export interface CommandRequest {
  operation: CreativeOperation;
  instruction: string;
  referenceAssetIds: string[];
  aspect?: CreativeAspect;
  /** How many separate generations this run costs. */
  runs: number;
  /** One per run when the runs were planned: each its own brief and only the pictures it needs. */
  frames?: Array<{ title: string; instruction: string; referenceAssetIds: string[] }>;
  /** Recorded against every result so a piece can be traced back. */
  audit: { commandId: string; trigger: string; values: CommandValues };
}

const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Every character of `query` appearing in order, for forgiving typed triggers. */
function isSubsequence(query: string, target: string) {
  let index = 0;
  for (const character of target) {
    if (character === query[index]) index += 1;
    if (index === query.length) return true;
  }
  return query.length === 0;
}

export function findCommand(trigger: string): CommandDefinition | undefined {
  const wanted = normalise(trigger);
  return COMMANDS.find((command) => normalise(command.trigger) === wanted)
    ?? COMMANDS.find((command) => command.aliases.some((alias) => normalise(alias) === wanted));
}

/**
 * Ranks commands for the palette.
 *
 * An exact trigger wins, then a prefix, then aliases, then words in the name or
 * description, and a loose subsequence last so a mistyped trigger still finds
 * its command. Built commands outrank the roadmap at equal relevance — someone
 * searching wants the thing they can use.
 */
export function searchCommands(query: string, limit = 40): CommandDefinition[] {
  const raw = query.trim().toLowerCase();
  const wanted = normalise(raw);

  const scored = COMMANDS.map((command) => {
    const trigger = normalise(command.trigger);
    const aliases = command.aliases.map(normalise);
    let score = 0;

    if (!wanted) score = 1;
    else if (trigger === wanted) score = 1000;
    else if (trigger.startsWith(wanted)) score = 600;
    else if (aliases.some((alias) => alias === wanted)) score = 500;
    else if (aliases.some((alias) => alias.startsWith(wanted))) score = 400;
    else if (trigger.includes(wanted)) score = 320;
    else if (command.name.toLowerCase().includes(raw)) score = 300;
    else if (aliases.some((alias) => alias.includes(wanted))) score = 200;
    else if (command.description.toLowerCase().includes(raw)) score = 120;
    else if (isSubsequence(wanted, trigger)) score = 60;

    if (score && command.status === "live") score += 25;
    return { command, score };
  });

  return scored
    .filter((entry) => entry.score > 0)
    .sort((first, second) => second.score - first.score || first.command.name.localeCompare(second.command.name))
    .slice(0, limit)
    .map((entry) => entry.command);
}


/**
 * What a command's safety class asks someone to attest to before it will run.
 *
 * Three different worries, so three different sentences. Permission protects
 * the person depicted; disclosure protects the audience who would otherwise
 * take generated content for a customer; attestation protects everyone from a
 * claim nobody can stand behind. A single "I agree" would cover none of them
 * honestly.
 */
export interface ConsentRequirement { title: string; confirmation: string; note: string }

const CONSENT: Record<CommandSafety, ConsentRequirement | null> = {
  standard: null,
  person_likeness: {
    title: "Using someone's likeness",
    confirmation: "Confirm you have permission to use this person's image.",
    note: "Results are visual simulations, kept as new objects — your original photograph is never altered. The command works only from what is visible and will not infer anything about the person.",
  },
  synthetic_person: {
    title: "Synthetic content",
    confirmation: "Confirm this will be published as AI-generated, not as a real person.",
    note: "The presenter is invented. It must never be presented as a real customer, employee or experience, and the output carries the disclosure wording with it.",
  },
  attested_claim: {
    title: "Real material and real claims",
    confirmation: "Confirm the material supplied is genuine and its claims can be substantiated.",
    note: "This command shapes what you supply. It will not invent an experience, a quote or a result, and it flags anything touching health, finances, earnings, safety or performance for human review.",
  },
};

/** The pictures a command will actually send: matching type, stored artwork, not muted. */
const sentPictures = (command: CommandDefinition, selection: CommandSelectionItem[]) =>
  selection.filter((item) => item.assetId && item.includeInContext !== false && (!command.selection?.types.length || command.selection.types.includes(item.nodeType)));

/** Those pictures once each, up to the four a request carries, in the order they are sent. */
function sentOnce(command: CommandDefinition, selection: CommandSelectionItem[]) {
  const seen = new Set<string>();
  return sentPictures(command, selection).filter((item) => {
    if (seen.has(item.assetId!)) return false;
    seen.add(item.assetId!);
    return true;
  }).slice(0, MAX_COMMAND_REFERENCES);
}

/** Where a picture's role is kept among the panel's values. */
export const roleKey = (itemId: string) => `role:${itemId}`;

/**
 * The pictures a command with `pictureRoles` sends, each with its role: the one
 * chosen in the panel, or a character sheet as a person and anything else as
 * the subject.
 */
export function commandPictures(command: CommandDefinition, values: CommandValues, selection: CommandSelectionItem[]): Array<{ item: CommandSelectionItem; role: PictureRole }> {
  if (!command.pictureRoles) return [];
  return sentOnce(command, selection).map((item) => ({
    item,
    role: pictureRole(values[roleKey(item.id)] ?? (item.nodeType === "character" ? "person" : "subject")),
  }));
}

export const consentRequirement = (command: CommandDefinition, selection: CommandSelectionItem[] = []): ConsentRequirement | null =>
  command.safety === "standard" && command.likenessFromSelection && sentPictures(command, selection).length
    ? CONSENT.person_likeness
    : CONSENT[command.safety];

export interface CommandReadiness {
  ok: boolean;
  /** Plain sentences naming what is missing, in the order worth fixing them. */
  problems: string[];
  /** Selected objects this command will actually send as pictures. */
  referenceAssetIds: string[];
}

/**
 * Whether a filled-in command may run.
 *
 * Muted artwork is treated as absent rather than quietly dropped: a selection
 * whose pictures are all excluded from AI context would otherwise satisfy the
 * count and then send nothing.
 */
export function checkCommand(
  command: CommandDefinition,
  values: CommandValues,
  selection: CommandSelectionItem[],
  options: { permissionConfirmed?: boolean; plan?: CommandFramePlan | null } = {},
): CommandReadiness {
  const problems: string[] = [];

  if (command.status !== "live") {
    return { ok: false, problems: [`${command.name} is on the roadmap and cannot run yet.`], referenceAssetIds: [] };
  }

  const rule = command.selection;
  const usable = selection.filter((item) => !rule?.types.length || rule.types.includes(item.nodeType));

  if (rule) {
    const muted = usable.filter((item) => item.assetId && item.includeInContext === false);
    const withArtwork = usable.filter((item) => item.assetId && item.includeInContext !== false);
    const counted = rule.requiresArtwork ? withArtwork : usable;

    if (counted.length < rule.min) {
      problems.push(
        rule.min === 1
          ? `Select ${rule.label.toLowerCase()} on the canvas first.`
          : `Select ${rule.min} objects — ${rule.label.toLowerCase()}.`,
      );
      if (rule.requiresArtwork && muted.length) {
        problems.push(`${muted.length === 1 ? "One selected picture has" : `${muted.length} selected pictures have`} “Include in AI context” unticked, so ${muted.length === 1 ? "it is" : "they are"} not counted.`);
      }
    } else if (rule.max && counted.length > rule.max) {
      problems.push(`This command takes at most ${rule.max} object${rule.max === 1 ? "" : "s"}; ${counted.length} are selected.`);
    }

    // A picture that is optional is never counted, so a muted one used to be
    // dropped without a word and the artwork made as if nothing was selected.
    if (!rule.requiresArtwork && command.output !== "text" && muted.length && !withArtwork.length) {
      problems.push(`${muted.length === 1 ? "The selected picture has" : `All ${muted.length} selected pictures have`} “Include in AI context” unticked, so the model would not see ${muted.length === 1 ? "it" : "them"}. Tick the box on the card, or deselect it to run without a picture.`);
    }
  }

  for (const input of command.inputs) {
    if (!input.required) continue;
    const value = values[input.key];
    if (value === undefined || value === null || String(value).trim() === "") {
      problems.push(`${input.label} is required.`);
    }
  }

  // A plan made for another number of frames would run some frames unbriefed
  // or drop some briefs; neither is what was reviewed.
  if (options.plan) {
    const runs = commandRuns(command, values);
    if (options.plan.frames.length !== runs) {
      problems.push(`The plan has ${options.plan.frames.length} frame${options.plan.frames.length === 1 ? "" : "s"} and the board ${runs}. Plan again, or clear the plan.`);
    }
    const empty = options.plan.frames.findIndex((frame) => !frame.brief.trim());
    if (empty >= 0) problems.push(`Frame ${empty + 1} in the plan needs a brief.`);
  }

  const consent = consentRequirement(command, selection);
  if (consent && !options.permissionConfirmed) problems.push(consent.confirmation);

  const referenceAssetIds = sentOnce(command, selection).map((item) => item.assetId!);

  return { ok: problems.length === 0, problems, referenceAssetIds };
}

/**
 * Turns a validated command into the request the canvas will send.
 *
 * Throws rather than returning something half-formed: a caller that skipped
 * `checkCommand` has a bug, and producing a request anyway would spend money on
 * it.
 */
export function buildCommandRequest(
  command: CommandDefinition,
  values: CommandValues,
  selection: CommandSelectionItem[],
  context: CommandContext,
  options: { permissionConfirmed?: boolean; plan?: CommandFramePlan | null } = {},
): CommandRequest {
  const readiness = checkCommand(command, values, selection, options);
  if (!readiness.ok) throw new Error(readiness.problems[0]);
  const instruction = command.instruction;
  if (!instruction) throw new Error(`${command.name} has no instruction to run.`);

  const aspectValue = values.aspect;
  const aspect = aspectValue === "square" || aspectValue === "portrait" || aspectValue === "landscape"
    ? aspectValue
    : undefined;

  const pictures = commandPictures(command, values, selection);
  const describe = (sent: typeof pictures) => (sent.length ? sent.map(({ item, role }) => ({ title: item.title, role })) : undefined);
  // Each planned frame carries only the pictures it was given, numbered in the
  // order they go out, so "Image 1" in its instruction is the first it gets.
  const frames = options.plan?.frames.map((frame) => {
    const chosen = pictures.filter(({ item }) => frame.assetIds.includes(item.assetId!));
    return {
      title: frame.title.trim() || "Frame",
      instruction: instruction(values, { ...context, pictureCount: chosen.length, pictures: describe(chosen), frame: { title: frame.title, brief: frame.brief.trim() } }),
      referenceAssetIds: chosen.map(({ item }) => item.assetId!),
    };
  });

  return {
    operation: command.resolveOperation?.(values) ?? command.operation,
    instruction: instruction(values, { ...context, pictureCount: readiness.referenceAssetIds.length, pictures: describe(pictures) }),
    referenceAssetIds: readiness.referenceAssetIds,
    aspect,
    runs: commandRuns(command, values),
    frames,
    audit: { commandId: command.id, trigger: command.trigger, values },
  };
}

/** The values a freshly opened panel starts with. */
export function defaultValues(command: CommandDefinition): CommandValues {
  const values: CommandValues = {};
  for (const input of command.inputs) {
    if (input.defaultValue !== undefined) values[input.key] = input.defaultValue;
  }
  return values;
}

/**
 * What one run is likely to cost.
 *
 * Image generations dominate, so they are priced per run and text is treated as
 * near-free rather than pretending to a precision the token count cannot give
 * before the fact.
 */
export const IMAGE_RUN_COST_USD = 0.04;
export function estimateCommandCost(command: CommandDefinition, values: CommandValues) {
  if (command.output === "text") return 0;
  return Number((commandRuns(command, values) * IMAGE_RUN_COST_USD).toFixed(2));
}

/** Reads `/trigger` out of what someone has typed, if that is what it is. */
export function parseSlash(input: string): { isCommand: boolean; query: string } {
  if (!input.startsWith("/")) return { isCommand: false, query: "" };
  return { isCommand: true, query: input.slice(1).trimStart() };
}
