import { Camera, Keyboard, Mic, Smartphone } from "lucide-react";
import type { ReactNode } from "react";
import type { Message } from "../hooks/useMessages.js";
import { messageText } from "../hooks/useMessages.js";

const SOURCE_ICON: Record<Message["source"], ReactNode> = {
  keyboard: <Keyboard className="size-3" />,
  voice: <Mic className="size-3" />,
  screenshot: <Camera className="size-3" />,
  mobile: <Smartphone className="size-3" />,
};

/**
 * PRD §7: user messages are right-aligned in a subtle filled bubble. The
 * asymmetry against the full-width unbubbled assistant is what makes the
 * transcript read like Claude rather than like Slack — so the bubble is
 * deliberately narrow (max 85%) and quiet.
 */
export function UserMessage({ message }: { message: Message }) {
  const text = messageText(message);
  const images = message.content.filter((b) => b.type === "image");

  return (
    <div className="flex flex-col items-end gap-1.5 py-3">
      {images.length > 0 && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
          {images.map((block, i) => (
            <div
              key={i}
              className="border-border bg-bubble text-fg-muted flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs"
            >
              <Camera className="size-3.5" />
              {block.type === "image" ? `${block.width}×${block.height}` : ""}
            </div>
          ))}
        </div>
      )}
      {text.length > 0 && (
        <div className="bg-bubble text-fg max-w-[85%] rounded-2xl rounded-br-md px-3.5 py-2.5 whitespace-pre-wrap">
          {text}
        </div>
      )}
      {message.source !== "keyboard" && (
        <span className="text-fg-subtle flex items-center gap-1 pr-1 text-xs">
          {SOURCE_ICON[message.source]}
          {message.source === "voice" ? "dictated" : message.source}
        </span>
      )}
    </div>
  );
}
