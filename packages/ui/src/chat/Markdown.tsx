"use client";

import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "./CodeBlock.js";

/**
 * Memoised on `content`: a streaming answer re-renders several times a second
 * and re-parsing unchanged markdown each time is the difference between smooth
 * and janky on a long thread.
 */
export const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <div className="text-fg [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="my-3 leading-[1.65]">{children}</p>,
          h1: ({ children }) => <h1 className="mt-6 mb-3 text-lg font-semibold">{children}</h1>,
          h2: ({ children }) => <h2 className="mt-6 mb-2 text-base font-semibold">{children}</h2>,
          h3: ({ children }) => <h3 className="mt-5 mb-2 text-sm font-semibold">{children}</h3>,
          ul: ({ children }) => <ul className="my-3 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="my-3 list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li className="leading-[1.65]">{children}</li>,
          a: ({ children, href }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline decoration-current/30 underline-offset-2 hover:decoration-current"
            >
              {children}
            </a>
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-border-strong text-fg-muted my-3 border-l-2 pl-3">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="border-border my-5" />,
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto">
              <table className="w-full text-sm">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-border border-b px-2 py-1.5 text-left font-medium">{children}</th>
          ),
          td: ({ children }) => (
            <td className="border-border/60 border-b px-2 py-1.5">{children}</td>
          ),
          code: ({ className, children }) => {
            const match = /language-(\w+)/.exec(className ?? "");
            const text = String(children).replace(/\n$/, "");
            if (match === null && !text.includes("\n")) {
              return (
                <code className="bg-bubble rounded px-1 py-0.5 font-mono text-[0.85em]">
                  {children}
                </code>
              );
            }
            return (
              <CodeBlock code={text} {...(match?.[1] === undefined ? {} : { lang: match[1] })} />
            );
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
