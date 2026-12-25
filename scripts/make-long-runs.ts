/**
 * Writes long copies of the dhdl.xvg files of a folder, for measuring what a long run costs
 * (scripts/browser/cost.cjs): every file keeps its place in the folder, and its rows are
 * written TIMES times one after the other with the time running on (scripts/lib/longRun.ts).
 * The samples repeat, so the output is not for free energies.
 *
 *   npx vite-node scripts/make-long-runs.ts -- FOLDER OUT TIMES
 *
 * FOLDER holds the unpacked files (for the benzene set of alchemtest: Coulomb/0000/dhdl.xvg ...).
 */
import { createWriteStream, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { once } from "node:events";
import { dirname, join, relative } from "node:path";
import { repeatRows } from "./lib/longRun";

const args = process.argv.slice(2).filter((a) => a !== "--");
const [folder, out, timesText] = args;
const times = Number(timesText);
if (args.length !== 3 || !Number.isInteger(times) || times < 1) {
  console.error("usage: npx vite-node scripts/make-long-runs.ts -- FOLDER OUT TIMES   (TIMES: a whole number of at least 1)");
  process.exit(2);
}

function xvgFiles(path: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(path).sort()) {
    const full = join(path, name);
    if (statSync(full).isDirectory()) found.push(...xvgFiles(full));
    else if (name.toLowerCase().endsWith(".xvg")) found.push(full);
  }
  return found;
}

const files = xvgFiles(folder);
if (files.length === 0) throw new Error(`no .xvg file under ${folder}`);

let rowsIn = 0;
let rowsOut = 0;
let bytesOut = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const rows = text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("#") && !line.startsWith("@")).length;
  const target = join(out, relative(folder, file));
  mkdirSync(dirname(target), { recursive: true });
  const stream = createWriteStream(target);
  for (const piece of repeatRows(text, times)) {
    bytesOut += Buffer.byteLength(piece);
    if (!stream.write(piece)) await once(stream, "drain");
  }
  stream.end();
  await once(stream, "finish");
  rowsIn += rows;
  rowsOut += rows * times;
}
console.log(`${files.length} files, ${rowsIn} rows -> ${rowsOut} rows (x${times}), ${(bytesOut / 1e6).toFixed(1)} MB, in ${out}`);
