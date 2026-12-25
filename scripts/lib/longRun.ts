/**
 * The rows of a dhdl.xvg written `times` times one after the other, with the time (ps) running on:
 * a file as long as that of a run `times` times as long. It is for measuring what a long run costs
 * to read and to analyse, not for free energies: the samples repeat.
 *
 * The text comes in pieces (the header, then one piece per copy), so that a long file is never
 * held as one string.
 */
export function* repeatRows(text: string, times: number): Generator<string> {
  if (!Number.isInteger(times) || times < 1) throw new Error(`times must be a whole number of at least 1, got ${times}`);
  const header: string[] = [];
  const rows: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    if (line.startsWith("#") || line.startsWith("@")) {
      if (rows.length > 0) throw new Error(`a header line follows the data rows: ${line.slice(0, 60)}`);
      header.push(line);
    } else {
      rows.push(line);
    }
  }
  if (rows.length < 2) throw new Error(`the file holds ${rows.length} data row(s); two are needed to know the time step`);

  // Each row as: leading blanks, time, the rest of the line.
  const parts = rows.map((row, i) => {
    const m = /^(\s*)(\S+)(.*)$/.exec(row);
    if (!m || !/^-?\d+(\.\d+)?$/.test(m[2])) throw new Error(`row ${i + 1} does not start with a time in plain decimals: ${row.slice(0, 60)}`);
    return { lead: m[1], time: Number(m[2]), rest: m[3], token: m[2] };
  });
  const decimals = parts[0].token.includes(".") ? parts[0].token.length - parts[0].token.indexOf(".") - 1 : 0;
  const step = parts[1].time - parts[0].time;
  if (!(step > 0)) throw new Error(`the time does not increase from row 1 to row 2 (${parts[0].token}, ${parts[1].token})`);
  /** Time from the first row of one copy to the first row of the next (ps). */
  const span = parts[parts.length - 1].time - parts[0].time + step;

  if (header.length > 0) yield header.join("\n") + "\n";
  yield rows.join("\n") + "\n";
  for (let copy = 1; copy < times; copy++) {
    yield parts.map((p) => `${p.lead}${(p.time + copy * span).toFixed(decimals)}${p.rest}`).join("\n") + "\n";
  }
}
