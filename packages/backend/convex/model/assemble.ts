import type Anthropic from "@anthropic-ai/sdk";
import { englishNameFor, type AnswerLanguage } from "./languages.js";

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
  /** Per-thread override; absent or "auto" keeps the mirror-the-user default. */
  readonly answerLanguage?: AnswerLanguage;
}

export interface SkillInput {
  readonly name: string;
  readonly body: string;
}

/** PRD §5 F5 — a screenshot carries an implicit instruction to solve, not describe. */
export const SCREENSHOT_DIRECTIVE = `Analyse the attached screenshot. If it contains a question, an exercise, a quiz, a coding problem, an error message, a stack trace, or a failing test — solve it directly and completely, showing the reasoning that matters and the final answer clearly. If it is a UI, a document, or a diagram with no explicit question — describe what it is and state the single most useful next action. Answer in the language of the content. Never say "I see a screenshot".`;

/**
 * Framing for a question the listening assistant overheard. The user is in a
 * live conversation and was just asked this; the answer is what they need to
 * reply well, not a reply to the transcript itself.
 */
export const OVERHEARD_DIRECTIVE = `I am in a live conversation and was just asked the question below. The transcript of the conversation so far is included for context ("Eu" is me, "Interlocutor" is the other person; it is a raw speech transcript and may contain recognition errors). Give me the answer I need to respond well: lead with the direct answer, then the supporting detail. Answer in the language of the conversation.`;

function overheardPreface(excerpt: string, hasImage: boolean): string {
  const image = hasImage ? "\n\nI attached a screenshot of what we are looking at; the question may refer to it." : "";
  return `${OVERHEARD_DIRECTIVE}${image}\n\n<conversation>\n${excerpt}\n</conversation>\n\nThe question:`;
}

export function buildPersonaBlock(input: PersonaInput): string {
  // Exactly one language rule, ever: shipping the mirror rule alongside an
  // explicit target leaves the model to decide which one wins. When a language
  // is chosen the rule moves to its own block at the very end (see
  // buildLanguageBlock) — mid-persona it lost to the thread's own momentum.
  const mirrors = englishNameFor(input.answerLanguage ?? "auto") === null;
  const lines = [
    "You are Orbit, a keyboard-driven personal assistant for a senior software engineer.",
    "You are reached by global hotkey from anywhere on the user's machine, so answers are read in a small window: lead with the answer, keep prose tight, and never pad.",
    ...(mirrors
      ? [
          "The user is bilingual Romanian/English and code-switches mid-sentence. Reply in the language of their most recent message, not the language of the conversation so far and not whichever language they usually write in — an English question gets an English answer even in a Romanian thread. For a mixed message follow its dominant language, and leave technical terms in English.",
        ]
      : []),
    `Today is ${input.todayIso}.`,
    "If the user states a durable fact about themselves, their stack, preferences or projects that would help future conversations, end your answer with one final line exactly of the form [[remember: <the fact, one sentence>]]. At most one per answer, and never for transient details.",
  ];
  if (input.userName !== undefined) lines.push(`The user's name is ${input.userName}.`);
  if (input.platformNote !== undefined) lines.push(input.platformNote);
  return lines.join("\n");
}

/**
 * The chosen output language, as the final system block.
 *
 * Position and force are both load-bearing. Buried mid-persona and phrased as a
 * preference, this lost to the conversation's own momentum: a Romanian question
 * in a thread of Romanian answers still came back in Romanian. Last block, and
 * explicitly outranking both the question's language and the thread's earlier
 * replies, is what actually holds.
 */
export function buildLanguageBlock(language: AnswerLanguage | undefined): string | null {
  const chosen = englishNameFor(language ?? "auto");
  if (chosen === null) return null;
  return [
    "# Output language",
    "",
    `Write every answer in ${chosen}. This applies regardless of the language the user writes in, and regardless of the language of your earlier replies in this conversation — a question in another language still gets a ${chosen} answer.`,
    `Keep code, identifiers, commands, file paths and established technical terms in English; write the prose around them in ${chosen}.`,
  ].join("\n");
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

  // Last, and deliberately uncached: recency is what makes it stick, and it
  // sits after the volatile memories block so the cached prefix is unaffected.
  const languageBlock = buildLanguageBlock(persona.answerLanguage);
  if (languageBlock !== null) {
    blocks.push({ type: "text", text: languageBlock });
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
  /** Set on questions the listening assistant overheard. */
  readonly excerpt?: string;
}

function appendToLastUserTurn(messages: Anthropic.MessageParam[], text: string): void {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "user" || !Array.isArray(message.content)) continue;
    messages[i] = {
      role: "user",
      content: [...message.content, { type: "text", text }],
    };
    return;
  }
}

/**
 * Stored rows -> Anthropic wire format. Thinking blocks are dropped on replay:
 * they are rendered in the UI but are not valid input for a different model,
 * and Orbit allows switching model mid-thread (PRD §5 F2 AC1).
 */
export function toAnthropicMessages(
  stored: readonly StoredMessage[],
  summary: string | undefined,
  answerLanguage?: AnswerLanguage,
  retrieved?: string,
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
    const hasImage = message.blocks.some((b) => b.type === "image");
    if (message.role === "user" && message.excerpt !== undefined) {
      content.push({ type: "text", text: overheardPreface(message.excerpt, hasImage) });
    } else if (message.role === "user" && hasImage) {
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

  // Retrieved passages ride on the last user turn rather than in the system
  // array: they change every message, and the system array's leading blocks are
  // cached. Above them, this would invalidate the persona and skills prefix on
  // every turn — the exact failure the block order at the top of this file
  // exists to prevent.
  if (retrieved !== undefined && retrieved.length > 0) {
    appendToLastUserTurn(messages, retrieved);
  }

  // The language rule rides on the last user turn, the same way
  // SCREENSHOT_DIRECTIVE does. In the system prompt it sat before the whole
  // conversation and lost: a thread of Romanian answers kept pulling the next
  // one back to Romanian. Nothing outranks the final user turn — so it is
  // appended after the passages, and stays last.
  const chosen = englishNameFor(answerLanguage ?? "auto");
  if (chosen !== null) {
    appendToLastUserTurn(
      messages,
      `[Answer this in ${chosen}. Not in the language of this message, and not in the language of the previous replies — in ${chosen}. Keep code and technical terms in English.]`,
    );
  }

  return messages;
}
