import type { RejectedFile, SourceFile } from "./analysis";

/** A file the user picked or dropped, before it is read. */
export interface PickedFile {
  name: string;
  /** Path inside the dropped folder, with "/" (just the name for a single file). */
  path: string;
  blob: Blob;
}

/** The program that wrote a file. */
export type Engine = "gromacs" | "amber";

/** The program a file name stands for: GROMACS .xvg, AMBER .out or .mdout, also packed; null for other names. */
export function engineOfName(name: string): Engine | null {
  const plain = name.toLowerCase().replace(/\.(gz|bz2)$/, "");
  if (plain.endsWith(".xvg")) return "gromacs";
  if (plain.endsWith(".out") || plain.endsWith(".mdout")) return "amber";
  return null;
}

export type InputKind = "xvg" | "amber" | "gzip" | "bzip2" | "other";

/** What a file name says about the file: GROMACS .xvg and AMBER .out / .mdout files are read, also gzipped. */
export function inputKind(name: string): InputKind {
  const lower = name.toLowerCase();
  const engine = engineOfName(lower);
  if (engine === null) return "other";
  if (lower.endsWith(".gz")) return "gzip";
  if (lower.endsWith(".bz2")) return "bzip2";
  return engine === "amber" ? "amber" : "xvg";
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
  /** Files of other kinds, which were left alone (a run folder holds many of them). */
  ignored: number;
}

/** Reads the .xvg and AMBER output files among the picked ones. */
export async function readPicked(picked: PickedFile[]): Promise<ReadInput> {
  const out: ReadInput = { sources: [], rejected: [], ignored: 0 };
  // In the order of the paths (window 2 before window 10): a folder is listed in no fixed order.
  const ordered = [...picked].sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
  for (const file of ordered) {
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
