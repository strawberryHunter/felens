import { readerOf, rejection, type ParsedFile, type RejectedFile } from "./analysis";
import { edrStartsWithFreeEnergy, NoFreeEnergyData } from "./gmxEdr";
import { isOutOfMemory, reasonOf } from "./memory";
import { inputKind, isEdrName, type PickedFile } from "./readInput";

/** Bytes that are taken from a file at a time. */
const PART_BYTES = 8 * 1024 * 1024;
/** How much of an energy file is looked at to tell whether it holds free-energy data: its list of terms and the start of its first frame. */
const EDR_HEAD_BYTES = 262144;

export interface OpenedFiles {
  parsed: ParsedFile[];
  /** Files that could not be read or hold nothing for this analysis, with the reason. */
  rejected: RejectedFile[];
  /** Files of other kinds, which were left alone (a run folder holds many of them). */
  ignored: number;
  /** Files whose text or numbers were read, also those that turned out to be something else. */
  read: number;
}

/** Told how much is read: bytes done and bytes in all. */
export type Progress = (done: number, total: number) => void;

/** A file whose content cannot be got. */
class Unreadable extends Error {}

/** One step of getting the content of a file. A failure is one of this file, but for a full memory. */
async function got<T>(step: Promise<T>): Promise<T> {
  try {
    return await step;
  } catch (error) {
    if (isOutOfMemory(error)) throw error;
    throw new Unreadable(`The file could not be read: ${reasonOf(error)}`);
  }
}

/** The content of a file in parts of `size` bytes; gzip data (first bytes 1f 8b) is unpacked, in parts as they come. */
async function* partsOf(blob: Blob, size: number): AsyncGenerator<Uint8Array> {
  const head = new Uint8Array(await got(blob.slice(0, 2).arrayBuffer()));
  if (head[0] !== 0x1f || head[1] !== 0x8b) {
    for (let at = 0; at < blob.size; at += size) yield new Uint8Array(await got(blob.slice(at, at + size).arrayBuffer()));
    return;
  }
  if (typeof DecompressionStream === "undefined") throw new Unreadable("The file could not be read: This browser cannot unpack gzip files; unpack the file first (gunzip).");
  const stream = blob.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  for (let part = await got(stream.read()); !part.done; part = await got(stream.read())) yield part.value;
}

/** Reads one file; `progress` is told the bytes that are done. */
async function readFile({ name, path, blob }: PickedFile, progress: (bytes: number) => void): Promise<ParsedFile> {
  if (inputKind(name) === "edr" && edrStartsWithFreeEnergy(new Uint8Array(await got(blob.slice(0, EDR_HEAD_BYTES).arrayBuffer()))) === false) {
    // The energy file of a run that wrote dhdl.xvg, or of a plain run: every run folder has them, and they can be large.
    throw new NoFreeEnergyData();
  }
  const reader = readerOf(name);
  let bytes = 0;
  // The frames of an energy file are read from the whole of it.
  for await (const part of partsOf(blob, isEdrName(name) ? blob.size : PART_BYTES)) {
    reader.push(part);
    bytes += part.length;
    progress(Math.min(bytes, blob.size)); // of a gzipped file more comes out than goes in
  }
  return { name, path, ...reader.finish() };
}

/**
 * Reads the .xvg, .edr and AMBER output files among the picked ones, one after the other and in
 * parts: of a file only its numbers stay in memory. Fails when the memory is full.
 */
export async function openFiles(picked: PickedFile[], progress: Progress = () => undefined): Promise<OpenedFiles> {
  const out: OpenedFiles = { parsed: [], rejected: [], ignored: 0, read: 0 };
  // In the order of the paths (window 2 before window 10): a folder is listed in no fixed order.
  const ordered = [...picked].sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
  const isRead = (file: PickedFile) => !["other", "bzip2"].includes(inputKind(file.name));
  const total = ordered.filter(isRead).reduce((n, file) => n + file.blob.size, 0);
  let done = 0;
  progress(0, total);
  for (const file of ordered) {
    if (!isRead(file)) {
      if (inputKind(file.name) === "other") out.ignored++;
      else out.rejected.push({ name: file.name, path: file.path, reason: "bzip2 files cannot be unpacked in the browser; unpack the file first (bunzip2)." });
      continue;
    }
    try {
      out.parsed.push(await readFile(file, (bytes) => progress(done + bytes, total)));
      out.read++;
    } catch (error) {
      out.rejected.push(rejection(file, error));
      if (!(error instanceof Unreadable || error instanceof NoFreeEnergyData)) out.read++;
    }
    done += file.blob.size;
    progress(done, total);
  }
  return out;
}
