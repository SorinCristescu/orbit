/**
 * Dictation eval: score Scribe configurations against hand-corrected references.
 *
 *   ELEVENLABS_API_KEY=… [ANTHROPIC_API_KEY=…] node packages/backend/scripts/stt-eval.ts <samples-dir> [--speed 1]
 *
 * Samples come from the desktop app run with ORBIT_SAVE_DICTATIONS=1: each
 * dictation leaves `<name>.webm`, `<name>.wav` (16 kHz mono) and a
 * `<name>.ref.txt` pre-filled with what was delivered. Correct the `.ref.txt`
 * files by hand (exact words, correct diacritics), then run this.
 *
 * Per configuration it reports:
 *   WER       word error rate, diacritics counted (what the user sees)
 *   WER-base  word error rate with diacritics stripped (did it hear the words?)
 *   diacr.    of the words that need a diacritic decision, how many are right
 *   latency   batch: request time; realtime: commit → final transcript
 *
 * `+restore` rows run the server's diacritics pass (Haiku + word-by-word merge)
 * on transcripts that came back with none, exactly as production does.
 *
 * Realtime audio is streamed at `--speed` × real time (1 = honest latency).
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  RESTORE_SYSTEM_PROMPT,
  hasRomanianDiacritics,
  mergeDiacritics,
  normalizeRomanian,
  skeleton,
} from "../convex/lib/romanian.ts";
import { audioMessage, parseMessage, realtimeUrl, TranscriptBuffer } from "../../ui/src/dictation/realtime.ts";

const API = "https://api.elevenlabs.io/v1";
const XI = process.env["ELEVENLABS_API_KEY"] ?? "";
const ANTHROPIC = process.env["ANTHROPIC_API_KEY"] ?? "";
const CHUNK_MS = 250;

interface Sample {
  name: string;
  webm: Uint8Array;
  wav: Uint8Array | null;
  reference: string;
}

interface Run {
  text: string;
  latencyMs: number;
  language?: string;
}

// --- metrics ---------------------------------------------------------------

function words(text: string, stripDiacritics: boolean): string[] {
  let t = normalizeRomanian(text).toLowerCase();
  if (stripDiacritics) t = t.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  return t
    .replace(/[^\p{L}\p{N}'\s-]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function editDistance(a: readonly string[], b: readonly string[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length] ?? 0;
}

function wer(reference: string, hypothesis: string, stripDiacritics: boolean): { errors: number; total: number } {
  const ref = words(reference, stripDiacritics);
  return { errors: editDistance(ref, words(hypothesis, stripDiacritics)), total: ref.length };
}

/** Words aligned on their skeleton; of those where either side has a diacritic, how many match exactly. */
function diacritics(reference: string, hypothesis: string): { right: number; total: number } {
  const ref = words(reference, false);
  const hyp = words(hypothesis, false);
  const a = ref.map(skeleton);
  const b = hyp.map(skeleton);
  const width = b.length + 1;
  const lcs = new Int32Array((a.length + 1) * width);
  const at = (i: number, j: number) => lcs[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  let right = 0;
  let total = 0;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      const r = ref[i] ?? "";
      const h = hyp[j] ?? "";
      if (hasRomanianDiacritics(r) || hasRomanianDiacritics(h)) {
        total++;
        if (r === h) right++;
      }
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return { right, total };
}

// --- engines ---------------------------------------------------------------

async function batch(sample: Sample, languageCode: string | null): Promise<Run> {
  const form = new FormData();
  form.append("file", new Blob([sample.webm], { type: "audio/webm" }), "dictation.webm");
  form.append("model_id", "scribe_v2");
  form.append("no_verbatim", "true");
  form.append("diarize", "false");
  form.append("tag_audio_events", "false");
  if (languageCode !== null) form.append("language_code", languageCode);
  const t0 = performance.now();
  const response = await fetch(`${API}/speech-to-text`, { method: "POST", headers: { "xi-api-key": XI }, body: form });
  if (!response.ok) throw new Error(`batch ${response.status}: ${await response.text()}`);
  const json = (await response.json()) as { text: string; language_code?: string };
  return {
    text: json.text,
    latencyMs: performance.now() - t0,
    ...(json.language_code === undefined ? {} : { language: json.language_code }),
  };
}

async function token(): Promise<string> {
  const response = await fetch(`${API}/single-use-token/realtime_scribe`, {
    method: "POST",
    headers: { "xi-api-key": XI, "Content-Type": "application/json" },
    body: "{}",
  });
  if (!response.ok) throw new Error(`token ${response.status}: ${await response.text()}`);
  return ((await response.json()) as { token: string }).token;
}

/** PCM16 payload of a 16 kHz mono WAV, as the app writes it. */
function pcmOf(wav: Uint8Array): Uint8Array {
  return wav.subarray(44);
}

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

async function realtime(
  sample: Sample,
  languageCode: string | null,
  secondaryLanguages: string[],
  speed: number,
): Promise<Run> {
  if (sample.wav === null) throw new Error("no .wav");
  const ws = new WebSocket(realtimeUrl({ token: await token(), languageCode, secondaryLanguages, keyterms: [] }));
  const buffer = new TranscriptBuffer();
  let language: string | undefined;
  let committedAt = 0;
  let onCommitted: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    onCommitted = resolve;
  });
  ws.onmessage = (event) => {
    const message = parseMessage(String(event.data));
    buffer.apply(message);
    if (message.kind === "committed") {
      committedAt = performance.now();
      onCommitted();
    }
    if (message.kind === "language") language = message.code;
    if (message.kind === "error") {
      console.warn(`  realtime ${message.type}: ${message.message}`);
      onCommitted();
    }
  };
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("socket error"));
  });

  const pcm = pcmOf(sample.wav);
  const step = (16_000 * 2 * CHUNK_MS) / 1000;
  for (let offset = 0; offset < pcm.length; offset += step) {
    ws.send(audioMessage(base64(pcm.subarray(offset, offset + step))));
    await new Promise((r) => setTimeout(r, CHUNK_MS / speed));
  }
  const sentAt = performance.now();
  ws.send(audioMessage("", true));
  await Promise.race([done, new Promise((r) => setTimeout(r, 5_000))]);
  await new Promise((r) => setTimeout(r, 400)); // the language arrives just after
  ws.close(1000);
  return {
    text: buffer.text(),
    latencyMs: committedAt > 0 ? committedAt - sentAt : Number.NaN,
    ...(language === undefined ? {} : { language }),
  };
}

async function restore(run: Run): Promise<Run> {
  const normalized = normalizeRomanian(run.text);
  const lang = (run.language ?? "").toLowerCase();
  if (ANTHROPIC === "" || !(lang === "ro" || lang === "ron") || hasRomanianDiacritics(normalized)) {
    return { ...run, text: normalized };
  }
  const t0 = performance.now();
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-4-5",
      max_tokens: 2000,
      system: RESTORE_SYSTEM_PROMPT,
      messages: [{ role: "user", content: normalized }],
    }),
  });
  if (!response.ok) return { ...run, text: normalized };
  const json = (await response.json()) as { content: { type: string; text?: string }[] };
  const corrected = json.content.map((b) => b.text ?? "").join("");
  return { ...run, text: mergeDiacritics(normalized, corrected), latencyMs: run.latencyMs + performance.now() - t0 };
}

// --- main ------------------------------------------------------------------

const CONFIGS: Record<string, (s: Sample, speed: number) => Promise<Run>> = {
  "batch auto": (s) => batch(s, null),
  "batch ro": (s) => batch(s, "ro"),
  "realtime ro+en": (s, speed) => realtime(s, "ro", ["en"], speed),
  "realtime auto": (s, speed) => realtime(s, null, [], speed),
  "realtime ro": (s, speed) => realtime(s, "ro", [], speed),
};

async function loadSamples(dir: string): Promise<Sample[]> {
  const files = await readdir(dir);
  const out: Sample[] = [];
  for (const file of files.filter((f) => f.endsWith(".ref.txt")).sort()) {
    const name = file.slice(0, -".ref.txt".length);
    if (!files.includes(`${name}.webm`)) continue;
    out.push({
      name,
      webm: new Uint8Array(await readFile(join(dir, `${name}.webm`))),
      wav: files.includes(`${name}.wav`) ? new Uint8Array(await readFile(join(dir, `${name}.wav`))) : null,
      reference: (await readFile(join(dir, file), "utf8")).trim(),
    });
  }
  return out;
}

function pct(n: number, d: number): string {
  return d === 0 ? "–" : `${((100 * n) / d).toFixed(1)}%`;
}

function median(values: number[]): number {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return v.length === 0 ? Number.NaN : (v[Math.floor(v.length / 2)] ?? Number.NaN);
}

async function main(): Promise<void> {
  const dir = process.argv[2];
  const speedFlag = process.argv.indexOf("--speed");
  const speed = speedFlag > 0 ? Number(process.argv[speedFlag + 1] ?? "1") : 1;
  if (dir === undefined || XI === "") {
    console.error("usage: ELEVENLABS_API_KEY=… node packages/backend/scripts/stt-eval.ts <samples-dir> [--speed 1]");
    process.exit(1);
  }
  const samples = await loadSamples(dir);
  console.log(`${samples.length} samples\n`);

  const rows: string[] = [];
  for (const [label, run] of Object.entries(CONFIGS)) {
    for (const withRestore of [false, true]) {
      if (withRestore && ANTHROPIC === "") continue;
      const name = withRestore ? `${label} +restore` : label;
      const totals = { e: 0, n: 0, eb: 0, nb: 0, dr: 0, dn: 0 };
      const latencies: number[] = [];
      for (const sample of samples) {
        try {
          let result = await run(sample, speed);
          if (withRestore) result = await restore(result);
          const w = wer(sample.reference, result.text, false);
          const wb = wer(sample.reference, result.text, true);
          const d = diacritics(sample.reference, result.text);
          totals.e += w.errors;
          totals.n += w.total;
          totals.eb += wb.errors;
          totals.nb += wb.total;
          totals.dr += d.right;
          totals.dn += d.total;
          latencies.push(result.latencyMs);
          if (w.errors > 0) console.log(`  [${name}] ${sample.name}\n    ref: ${sample.reference}\n    got: ${result.text}`);
        } catch (error) {
          console.warn(`  [${name}] ${sample.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      rows.push(
        `| ${name.padEnd(24)} | ${pct(totals.e, totals.n).padStart(6)} | ${pct(totals.eb, totals.nb).padStart(8)} | ${pct(totals.dr, totals.dn).padStart(6)} | ${Math.round(median(latencies)).toString().padStart(6)} ms |`,
      );
    }
  }
  console.log("\n| config                   |    WER | WER-base | diacr. | latency p50 |");
  console.log("|--------------------------|--------|----------|--------|-------------|");
  for (const row of rows) console.log(row);
}

void main();
