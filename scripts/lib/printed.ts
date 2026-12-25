/**
 * Numbers as C prints them, for comparing stored values with the text a program wrote from them.
 */

/**
 * The number that printf("%.8g") writes for `v`: eight significant digits. C rounds the exact
 * binary value and sends an exact tie to the even digit; JavaScript's toPrecision sends a tie
 * up. Ties are common among 4-byte floats, which often end in .25, .125 and the like.
 */
export function printed8(v: number): number {
  if (v === 0 || !Number.isFinite(v)) return v;
  const size = Math.abs(v);
  const [mantissa, exponent] = size.toExponential(7).split("e");
  let digits = Number(mantissa.replace(".", ""));
  // The exact decimal digits of the value: 100 are more than any float of ordinary size has.
  const exact = size.toPrecision(100).replace(/e.*$/, "").replace(".", "").replace(/^0+/, "");
  const tie = exact[8] === "5" && /^0*$/.test(exact.slice(9));
  if (tie && digits % 2 === 1) digits -= 1;
  return Math.sign(v) * Number(`${digits}e${Number(exponent) - 7}`);
}

/** The number that printf("%.4f") writes for `v`, with an exact tie sent to the even digit. */
export function printed4f(v: number): number {
  if (!Number.isFinite(v)) return v;
  const size = Math.abs(v);
  // The exact decimal digits of the value: the first four decimals, and what is left after them.
  const exact = size.toFixed(100);
  const rest = exact.slice(exact.indexOf(".") + 5);
  const half = `5${"0".repeat(rest.length - 1)}`;
  let units = Number(exact.slice(0, exact.indexOf(".") + 5).replace(".", ""));
  if (rest > half || (rest === half && units % 2 === 1)) units += 1;
  return (Math.sign(v) * units) / 1e4;
}
