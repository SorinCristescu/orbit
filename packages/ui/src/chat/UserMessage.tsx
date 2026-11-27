import { Camera, Ear, Keyboard, Mic, Smartphone } from "lucide-react";
import type { ReactNode } from "react";
import type { Message } from "../hooks/useMessages";
import { messageText } from "../hooks/useMessages";
import { ImageThumb } from "./ImageThumb";

const SOURCE_ICON: Record<Message["source"], ReactNode> = {
  keyboard: <Keyboard className="size-3" />,
  voice: <Mic className="size-3" />,
  screenshot: <Camera className="size-3" />,
  mobile: <Smartphone className="size-3" />,
  overheard: <Ear className="size-3" />,
};

const SOURCE_LABEL: Partial<Record<Message["source"], string>> = {
  voice: "dictated",
  overheard: "heard in conversation",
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
          {images.map((block, i) =>
            block.type === "image" ? (
              <ImageThumb
                key={i}
                storageId={block.storageId}
                width={block.width}
                height={block.height}
              />
            ) : null,
          )}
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
          {SOURCE_LABEL[message.source] ?? message.source}
        </span>
      )}
      {message.conversationExcerpt !== undefined && (
        <details className="text-fg-subtle max-w-[85%] pr-1 text-xs">
          <summary className="cursor-pointer text-right">Conversation</summary>
          <p className="mt-1 whitespace-pre-wrap">{message.conversationExcerpt}</p>
        </details>
      )}
    </div>
  );
}
