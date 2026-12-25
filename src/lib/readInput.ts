import type { RejectedFile, SourceFile } from "./analysis";

/** A file the user picked or dropped, before it is read. */
export interface PickedFile {
  name: string;
  /** Path inside the dropped folder, with "/" (just the name for a single file). */
  path: string;
  blob: Blob;
}

export type InputKind = "xvg" | "gzip" | "bzip2" | "other";

/** What a file name says about the file: only .xvg files (also gzipped) are read. */
export function inputKind(name: string): InputKind {
  const lower = name.toLowerCase();
  if (lower.endsWith(".xvg")) return "xvg";
  if (lower.endsWith(".xvg.gz")) return "gzip";
  if (lower.endsWith(".xvg.bz2")) return "bzip2";
  return "other";
}

/** Text of a file; gzip data (first bytes 1f 8b) is unpacked first. */
export async function bytesToText(blob: Blob): Promise<string> {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (head[0] !== 0x1f || head[1] !== 0x8b) return blob.text();
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot unpack gzip files; unpack the file first (gunzip).");
  return new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

export interface ReadInput {
  sources: SourceFile[];
  /** Files that could not be read, with the reason. */
  rejected: RejectedFile[];
  /** Files that are not .xvg and were left alone (a run folder holds many of them). */
  ignored: number;
}

/** Reads the .xvg files among the picked ones. */
export async function readPicked(picked: PickedFile[]): Promise<ReadInput> {
  const out: ReadInput = { sources: [], rejected: [], ignored: 0 };
  for (const file of picked) {
    const kind = inputKind(file.name);
    if (kind === "other") {
      out.ignored++;
    } else if (kind === "bzip2") {
      out.rejected.push({ name: file.name, path: file.path, reason: "bzip2 files cannot be unpacked in the browser; unpack the file first (bunzip2)." });
    } else {
      try {
        out.sources.push({ name: file.name, path: file.path, text: await bytesToText(file.blob) });
      } catch (error) {
        out.rejected.push({ name: file.name, path: file.path, reason: `The file could not be read: ${error instanceof Error ? error.message : String(error)}` });
      }
    }
  }
  return out;
}
