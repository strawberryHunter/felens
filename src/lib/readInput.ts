/** A file the user picked or dropped, before it is read. */
export interface PickedFile {
  name: string;
  /** Path inside the dropped folder, with "/" (just the name for a single file). */
  path: string;
  blob: Blob;
}

/** The program that wrote a file. */
export type Engine = "gromacs" | "amber";

/** True for the name of a GROMACS energy file (.edr, also gzipped): a binary file, read as bytes. */
export function isEdrName(name: string): boolean {
  return /\.edr(\.gz)?$/i.test(name);
}

/** The program a file name stands for: GROMACS .xvg or .edr, AMBER .out or .mdout, also packed; null for other names. */
export function engineOfName(name: string): Engine | null {
  const plain = name.toLowerCase().replace(/\.(gz|bz2)$/, "");
  if (plain.endsWith(".xvg") || plain.endsWith(".edr")) return "gromacs";
  if (plain.endsWith(".out") || plain.endsWith(".mdout")) return "amber";
  return null;
}

export type InputKind = "xvg" | "edr" | "amber" | "gzip" | "bzip2" | "other";

/** What a file name says about the file: GROMACS .xvg and .edr and AMBER .out / .mdout files are read, also gzipped. */
export function inputKind(name: string): InputKind {
  const lower = name.toLowerCase();
  const engine = engineOfName(lower);
  if (engine === null) return "other";
  if (lower.endsWith(".gz")) return "gzip";
  if (lower.endsWith(".bz2")) return "bzip2";
  if (lower.endsWith(".edr")) return "edr";
  return engine === "amber" ? "amber" : "xvg";
}
