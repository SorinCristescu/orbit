"use client";

import { useEffect, useState } from "react";
import { Volume2 } from "lucide-react";
import { useAction } from "convex/react";
import { api } from "@orbit/backend/api";
import { Button } from "../components/ui/Button";
import { Spinner } from "../state/Spinner";
import { useSpeech } from "../hooks/useSpeech";

/**
 * One sentence carrying all five Romanian diacritics, so a voice's handling of
 * ă, â, î, ș and ț can be judged in a single listen rather than inferred.
 */
const PREVIEW_TEXT =
  "Bună seara! Aș vrea să-ți arăt cum sună o propoziție în română, cu toate diacriticele: ăsta, câine, întrebare, și țară.";

/**
 * Choosing the read-aloud voice.
 *
 * The default was an English premade voice with no way to change it, which is
 * why Romanian answers have always sounded English-accented. Whether a voice
 * handles Romanian is not something the app can measure — it is something the
 * user hears — so this lists the voices and plays the same sentence through
 * each one.
 */
export function VoiceSection({
  voiceId,
  onChange,
}: {
  voiceId: string;
  onChange: (voiceId: string) => void;
}) {
  const listVoices = useAction(api.elevenlabs.listVoices);
  const speech = useSpeech();
  const [voices, setVoices] = useState<{ voiceId: string; name: string; labels: string }[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    listVoices({})
      .then((list) => live && setVoices(list))
      .catch((e: unknown) => {
        const data = (e as { data?: { message?: string } }).data;
        if (live) setError(data?.message ?? "Could not load the voice list.");
      });
    return () => {
      live = false;
    };
  }, [listVoices]);

  const current = voices?.find((v) => v.voiceId === voiceId);

  return (
    <div className="space-y-1">
      <p className="text-fg text-sm font-medium">Read-aloud voice</p>
      <p className="text-fg-subtle text-xs">
        Preview speaks one Romanian sentence with every diacritic in it.
      </p>
      {error !== null ? (
        /* The list is a convenience; the voice id is the actual setting. When
           listing is unavailable — a key without voices_read, say — pasting an
           id still works, and Preview still plays, because speech uses a
           different permission. */
        <div className="space-y-1.5">
          <p className="text-danger text-sm">{error}</p>
          <div className="flex items-center gap-2">
            <input
              value={voiceId}
              onChange={(e) => onChange(e.target.value.trim())}
              placeholder="Voice ID"
              aria-label="Voice ID"
              className="border-border bg-canvas text-fg placeholder:text-fg-subtle focus:border-border-strong min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-sm outline-none focus:ring-2 focus:ring-(--ring)"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={speech.status === "loading" || voiceId.trim() === ""}
              onClick={() => void speech.speak(PREVIEW_TEXT, voiceId)}
            >
              {speech.status === "loading" ? <Spinner className="size-3.5" /> : <Volume2 />} Preview
            </Button>
          </div>
        </div>
      ) : voices === null ? (
        <div className="py-2">
          <Spinner className="text-fg-subtle size-4" />
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <select
            value={voiceId}
            onChange={(e) => onChange(e.target.value)}
            className="border-border bg-canvas text-fg focus:border-border-strong min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-sm outline-none focus:ring-2 focus:ring-(--ring)"
          >
            {/* A voice that is set but no longer in the account would otherwise
                render as an empty select claiming the first voice is chosen. */}
            {current === undefined && voiceId !== "" && (
              <option value={voiceId}>Current voice ({voiceId.slice(0, 8)}…)</option>
            )}
            {voices.map((voice) => (
              <option key={voice.voiceId} value={voice.voiceId}>
                {voice.name}
                {voice.labels === "" ? "" : ` — ${voice.labels}`}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            disabled={speech.status === "loading"}
            onClick={() => void speech.speak(PREVIEW_TEXT, voiceId)}
          >
            {speech.status === "loading" ? <Spinner className="size-3.5" /> : <Volume2 />} Preview
          </Button>
        </div>
      )}
    </div>
  );
}
