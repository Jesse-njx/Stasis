// Video, audio and photo handling. The host owns all of it: the agent never receives a file.
// It can only ask, through stasis_look, what is visible at a moment it names, and read the transcript.
//
// Two optional model routes do the perception, both OpenAI-compatible:
//   VISION_BASE_URL / VISION_MODEL / VISION_API_KEY   describes frames and photos
//   STT_BASE_URL / STT_MODEL / STT_API_KEY            transcribes speech when the recorder sent no transcript
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import * as domain from "./domain.ts";
import { mediaDir } from "./store.ts";
import type { Item, Segment } from "./store.ts";

const run = promisify(execFile);
const env = process.env;

export const visionEnabled = Boolean(env.VISION_BASE_URL && env.VISION_MODEL);
export const sttEnabled = Boolean(env.STT_BASE_URL);
export const describeRoutes = () => ({ vision: visionEnabled ? env.VISION_MODEL! : null, stt: sttEnabled ? env.STT_MODEL || "whisper-1" : null });

export async function probe(file: string) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file], { timeout: 30_000 }).catch(() => {
    throw new Error("This recording cannot be read. It may be empty or cut off; record it again.");
  });
  const info = JSON.parse(stdout) as { format?: { duration?: string }; streams?: { codec_type: string }[] };
  const kinds = (info.streams ?? []).map((s) => s.codec_type);
  return { duration: Number(info.format?.duration) || 0, hasAudio: kinds.includes("audio"), hasVideo: kinds.includes("video") };
}

/** Browser recordings (WebM) usually arrive without a duration or seek index. Rewriting the container adds both; the streams are untouched. */
export async function makeSeekable(file: string, ext: string) {
  if (ext !== ".webm" && ext !== ".weba") return; // .weba: a voice memo from the in-page hold-to-talk button
  const tmp = `${file}.remux.webm`;
  try {
    await run("ffmpeg", ["-y", "-v", "error", "-i", file, "-c", "copy", "-f", "webm", tmp], { timeout: 120_000 });
    fs.renameSync(tmp, file);
  } catch {
    fs.rmSync(tmp, { force: true }); // keep the original; it still plays from the start
  }
}

/** One frame of a video as a JPEG, cached on disk. For a photo this is the photo itself. */
export async function frame(it: Item, at: number): Promise<string> {
  if (domain.itemKind(it) === "image") return domain.itemPath(it);
  const dir = path.join(mediaDir(), it.id);
  const out = path.join(dir, `f-${String(Math.round(at * 1000)).padStart(9, "0")}.jpg`);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(dir, { recursive: true });
  await run("ffmpeg", ["-y", "-v", "error", "-ss", String(at), "-i", domain.itemPath(it), "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "4", out], { timeout: 60_000 });
  if (!fs.existsSync(out)) throw new Error(`No frame at ${domain.clock(at)}.`);
  return out;
}

export async function transcribe(it: Item): Promise<Segment[] | null> {
  if (!sttEnabled) return null;
  const dir = path.join(mediaDir(), it.id);
  fs.mkdirSync(dir, { recursive: true });
  const audio = path.join(dir, "audio.mp3");
  await run("ffmpeg", ["-y", "-v", "error", "-i", domain.itemPath(it), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", audio], { timeout: 300_000 });
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(audio)], { type: "audio/mpeg" }), "audio.mp3");
  form.append("model", env.STT_MODEL || "whisper-1");
  form.append("response_format", "verbose_json");
  const res = await fetch(`${env.STT_BASE_URL!.replace(/\/$/, "")}/audio/transcriptions`, { method: "POST", headers: env.STT_API_KEY ? { Authorization: `Bearer ${env.STT_API_KEY}` } : {}, body: form, signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`Transcription failed (${res.status}).`);
  const out = (await res.json()) as { text?: string; segments?: { start: number; end: number; text: string }[] };
  if (out.segments?.length) return out.segments.map((s) => ({ start: s.start, end: s.end, text: s.text.trim() })).filter((s) => s.text);
  return out.text?.trim() ? [{ start: 0, end: it.media?.duration ?? 0, text: out.text.trim() }] : [];
}

/** Asks the vision model one question about a few images. It is told to report only what it can see. */
export async function describe(images: { label: string; file: string }[], question: string): Promise<string> {
  if (!visionEnabled) throw new Error("No vision model is configured, so frames and photos cannot be looked at. Work from the transcript.");
  const content: unknown[] = [
    {
      type: "text",
      text: `You are the eyes of a quality auditor in a small factory. Report only what is actually visible. Read out every legible piece of text exactly: labels, tags, gauge ids, dates, part numbers, signatures, whiteboard lines. If something is blurred, hidden or not shown, say so; never guess.\n\nQuestion: ${question}\n\nAnswer with one short paragraph per image, each starting with its label in square brackets.`,
    },
  ];
  for (const img of images) {
    content.push({ type: "text", text: `[${img.label}]` });
    content.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(img.file).toString("base64")}` } });
  }
  const res = await fetch(`${env.VISION_BASE_URL!.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(env.VISION_API_KEY ? { Authorization: `Bearer ${env.VISION_API_KEY}` } : {}) },
    body: JSON.stringify({ model: env.VISION_MODEL, max_tokens: Number(env.VISION_MAX_TOKENS) || 4000, temperature: 0, reasoning_effort: "low", messages: [{ role: "user", content }] }),
    signal: AbortSignal.timeout(Number(env.VISION_TIMEOUT_MS) || 240_000),
  });
  if (!res.ok) throw new Error(`The vision model refused the request (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const text = ((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("The vision model returned nothing.");
  return text;
}

/** Everything the host can learn about a new recording before the agent sees it: length, a seekable file, and a transcript. */
export async function prepare(it: Item) {
  const kind = domain.itemKind(it);
  if (kind === "image") return void (it.media ??= { duration: 0, hasAudio: false, transcript: [], transcriptSource: "none", looks: [] });
  await makeSeekable(domain.itemPath(it), path.extname(it.filename).toLowerCase());
  const info = await probe(domain.itemPath(it));
  it.media = { duration: info.duration || it.media?.duration || 0, hasAudio: info.hasAudio, transcript: it.media?.transcript ?? [], transcriptSource: it.media?.transcriptSource ?? "none", looks: it.media?.looks ?? [] };
  if (!it.media.transcript.length && info.hasAudio) {
    const segments = await transcribe(it).catch((err) => (console.error(`Transcription of ${it.id} failed:`, err), null));
    if (segments?.length) Object.assign(it.media, { transcript: segments, transcriptSource: "stt" });
  }
}
