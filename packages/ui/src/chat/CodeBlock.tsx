"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import type { Highlighter } from "shiki";
import { cn } from "../lib/cn.js";

/**
 * Shiki loads a WASM engine and per-language grammars. A fixed, small language
 * set keeps that from becoming megabytes; the full bundle is not worth it for
 * a chat surface. Unlisted languages render as plain text, which is fine.
 */
const LANGS = [
  "typescript",
  "tsx",
  "javascript",
  "jsx",
  "json",
  "python",
  "rust",
  "go",
  "sql",
  "bash",
  "html",
  "css",
  "yaml",
  "markdown",
  "diff",
] as const;

let highlighterPromise: Promise<Highlighter> | null = null;

async function getHighlighter(): Promise<Highlighter> {
  if (highlighterPromise === null) {
    highlighterPromise = import("shiki").then((shiki) =>
      shiki.createHighlighter({
        themes: ["vitesse-light", "vitesse-dark"],
        langs: [...LANGS],
      }),
    );
  }
  return highlighterPromise;
}

function normalizeLang(raw: string | undefined): string {
  const lang = (raw ?? "").toLowerCase();
  if (lang === "ts") return "typescript";
  if (lang === "js") return "javascript";
  if (lang === "sh" || lang === "shell" || lang === "zsh") return "bash";
  if (lang === "yml") return "yaml";
  if (lang === "md") return "markdown";
  return (LANGS as readonly string[]).includes(lang) ? lang : "text";
}

export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const language = normalizeLang(lang);

  useEffect(() => {
    let cancelled = false;
    if (language === "text") {
      setHtml(null);
      return;
    }
    void getHighlighter()
      .then((h) =>
        h.codeToHtml(code, {
          lang: language,
          themes: { light: "vitesse-light", dark: "vitesse-dark" },
          defaultColor: false,
        }),
      )
      // Highlighting is decoration: a failure must fall back to plain code,
      // never blank the message.
      .then((out) => {
        if (!cancelled) setHtml(out);
      })
      .catch(() => {
        if (!cancelled) setHtml(null);
      });
    return () => {
      cancelled = true;
    };
  }, [code, language]);

  const copy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="group/code border-border bg-sidebar relative my-3 overflow-hidden rounded-lg border">
      <div className="border-border/70 text-fg-subtle flex items-center justify-between border-b px-3 py-1.5 text-xs">
        <span className="font-mono">{lang ?? "text"}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : "Copy code"}
          className="hover:text-fg flex items-center gap-1 rounded px-1 py-0.5 transition-colors duration-(--duration-fast)"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div
        className={cn(
          "overflow-x-auto p-3 font-mono text-[0.8125rem] leading-[1.7]",
          "[&_pre]:!bg-transparent [&_code]:!bg-transparent",
          "[&_.shiki,&_.shiki_span]:![color:var(--shiki-light)]",
          "dark:[&_.shiki,&_.shiki_span]:![color:var(--shiki-dark)]",
        )}
      >
        {html === null ? (
          <pre>
            <code>{code}</code>
          </pre>
        ) : (
          <div dangerouslySetInnerHTML={{ __html: html }} />
        )}
      </div>
    </div>
  );
}
