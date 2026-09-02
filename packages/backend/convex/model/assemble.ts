import type Anthropic from "@anthropic-ai/sdk";

/**
 * PRD §6.4 — block order is load-bearing, not cosmetic. Prompt caching is a
 * prefix match, so the two stable blocks must precede the volatile one. Putting
 * memories (which change per message) above skills would invalidate the skill
 * cache on every turn and turn a rounding error back into a cost.
 */
export interface PersonaInput {
  readonly userName: string | undefined;
  readonly todayIso: string;
  readonly platformNote: string | undefined;
}

export interface SkillInput {
  readonly name: string;
  readonly body: string;
}

/** PRD §5 F5 — a screenshot carries an implicit instruction to solve, not describe. */
export const SCREENSHOT_DIRECTIVE = `Analyse the attached screenshot. If it contains a question, an exercise, a quiz, a coding problem, an error message, a stack trace, or a failing test — solve it directly and completely, showing the reasoning that matters and the final answer clearly. If it is a UI, a document, or a diagram with no explicit question — describe what it is and state the single most useful next action. Answer in the language of the content. Never say "I see a screenshot".`;

export function buildPersonaBlock(input: PersonaInput): string {
  const lines = [
    "You are Orbit, a keyboard-driven personal assistant for a senior software engineer.",
    "You are reached by global hotkey from anywhere on the user's machine, so answers are read in a small window: lead with the answer, keep prose tight, and never pad.",
    "The user is bilingual Romanian/English and code-switches mid-sentence. Reply in the language the user used; for a mixed message, follow the dominant language and leave technical terms in English.",
    `Today is ${input.todayIso}.`,
    "If the user states a durable fact about themselves, their stack, preferences or projects that would help future conversations, end your answer with one final line exactly of the form [[remember: <the fact, one sentence>]]. At most one per answer, and never for transient details.",
  ];
  if (input.userName !== undefined) lines.push(`The user's name is ${input.userName}.`);
  if (input.platformNote !== undefined) lines.push(input.platformNote);
  return lines.join("\n");
}

export function buildSkillsBlock(skills: readonly SkillInput[]): string | null {
  if (skills.length === 0) return null;
  const sections = skills.map((s) => `## ${s.name}\n\n${s.body}`);
  return `# Active Skills\n\n${sections.join("\n\n---\n\n")}`;
}

export function buildMemoriesBlock(memories: readonly string[]): string | null {
  if (memories.length === 0) return null;
  const items = memories.map((m) => `- ${m}`).join("\n");
  return `# What you remember about this user\n\n${items}`;
}

/**
 * Assembles the system array. The persona and skills blocks carry
 * `cache_control: ephemeral` (PRD §6.4, §5 F8 AC3); memories deliberately do
 * not, because they change per message and would poison the prefix.
 */
export function buildSystem(
  persona: PersonaInput,
  skills: readonly SkillInput[],
  memories: readonly string[],
): Anthropic.TextBlockParam[] {
  const blocks: Anthropic.TextBlockParam[] = [
    {
      type: "text",
      text: buildPersonaBlock(persona),
      cache_control: { type: "ephemeral" },
    },
  ];

  const skillsBlock = buildSkillsBlock(skills);
  if (skillsBlock !== null) {
    blocks.push({
      type: "text",
      text: skillsBlock,
      cache_control: { type: "ephemeral" },
    });
  }

  const memoriesBlock = buildMemoriesBlock(memories);
  if (memoriesBlock !== null) {
    blocks.push({ type: "text", text: memoriesBlock });
  }

  return blocks;
}

export interface StoredBlock {
  readonly type: "text" | "image" | "thinking";
  readonly text?: string;
  readonly thinking?: string;
  readonly imageUrl?: string;
  readonly mimeType?: string;
}

export interface StoredMessage {
  readonly role: "user" | "assistant";
  readonly blocks: readonly StoredBlock[];
}

/**
 * Stored rows -> Anthropic wire format. Thinking blocks are dropped on replay:
 * they are rendered in the UI but are not valid input for a different model,
 * and Orbit allows switching model mid-thread (PRD §5 F2 AC1).
 */
export function toAnthropicMessages(
  stored: readonly StoredMessage[],
  summary: string | undefined,
): Anthropic.MessageParam[] {
  const messages: Anthropic.MessageParam[] = [];

  if (summary !== undefined && summary.length > 0) {
    messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: `Summary of the earlier part of this conversation:\n\n${summary}`,
        },
      ],
    });
    messages.push({
      role: "assistant",
      content: [{ type: "text", text: "Understood — I have that context." }],
    });
  }

  for (const message of stored) {
    const content: Anthropic.ContentBlockParam[] = [];
    // PRD §5 F5: a user turn carrying an image is an instruction to solve,
    // not to describe — whether or not the user typed anything alongside it.
    if (message.role === "user" && message.blocks.some((b) => b.type === "image")) {
      content.push({ type: "text", text: SCREENSHOT_DIRECTIVE });
    }
    for (const block of message.blocks) {
      if (block.type === "text" && block.text !== undefined && block.text.length > 0) {
        content.push({ type: "text", text: block.text });
      } else if (
        block.type === "image" &&
        block.imageUrl !== undefined &&
        block.mimeType !== undefined
      ) {
        content.push({ type: "image", source: { type: "url", url: block.imageUrl } });
      }
    }
    // A row with only a thinking block, or an errored assistant turn, has
    // nothing to replay. Sending an empty content array is a 400.
    if (content.length > 0) messages.push({ role: message.role, content });
  }

  return messages;
}
