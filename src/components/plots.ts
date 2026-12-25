import * as Plot from "@observablehq/plot";
import type { Estimate } from "../lib/analysis";
import type { EnergyUnit } from "../lib/constants";
import { ESTIMATORS, type ConvergenceRow, type DhdlPoint, type OverlapCell, type StepPoint } from "../lib/figureData";
import { formatEstimate, formatNumber } from "../lib/format";
import type { ChartTheme } from "../theme";

const FONT = '"Inter Variable", system-ui, sans-serif';
const SVG = "http://www.w3.org/2000/svg";
const MARGIN = { right: 18, bottom: 44, left: 58 };

/** Size of a figure drawn into a space of the given width, in px: text keeps its size on a phone and on a wide screen. */
export function figureSize(available: number): { width: number; height: number } {
  const width = Math.min(640, Math.max(300, Math.round(available)));
  return { width, height: Math.round(Math.min(380, Math.max(270, width * 0.68))) };
}

/** Width of a label at 12 px, estimated a little generously: nothing is measured, so a figure is the same everywhere. */
export function labelWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += ch === " " ? 3.6 : /[0-9−–±]/.test(ch) ? 7.4 : /[A-Z]/.test(ch) ? 8.2 : /[iljt.,:·()]/.test(ch) ? 4 : 6.6;
  return width;
}

interface LegendEntry {
  name: string;
  color: string;
  /** A dot for a series, a dashed stroke for a reference line. */
  key?: "dot" | "dash";
}

const KEY = { dot: 14, dash: 26 };
const BETWEEN = 16;

function legendWidth(entries: LegendEntry[]): number {
  return entries.reduce((sum, entry) => sum + KEY[entry.key ?? "dot"] + labelWidth(entry.name), 0) + BETWEEN * Math.max(0, entries.length - 1);
}

/** Top margin: the axis title and the legend share one row when they fit, else the legend gets a row of its own. */
function topMargin(width: number, axisTitle: string, entries: LegendEntry[]): number {
  return entries.length > 0 && labelWidth(axisTitle) + legendWidth(entries) + 28 > width - MARGIN.right ? 58 : 36;
}

function element(context: Plot.Context, name: string, attributes: Record<string, string | number>): SVGElement {
  const made = context.document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  return made as SVGElement;
}

/** Names of the series, each after a key of its colour, in the top margin and ending at the right edge. */
function legend(theme: ChartTheme, entries: LegendEntry[]): Plot.RenderFunction {
  return (_index, _scales, _values, dimensions, context) => {
    const group = element(context, "g", { "aria-label": "legend" });
    const y = dimensions.marginTop - 22;
    let x = dimensions.width - dimensions.marginRight - legendWidth(entries);
    for (const entry of entries) {
      const key = entry.key ?? "dot";
      if (key === "dash") group.append(element(context, "line", { x1: x, x2: x + 18, y1: y, y2: y, stroke: entry.color, "stroke-width": 1.5, "stroke-dasharray": "6 4" }));
      else group.append(element(context, "circle", { cx: x + 4, cy: y, r: 4, fill: entry.color }));
      // Plot centres text by default: a label starts right after its key.
      const label = element(context, "text", { x: x + KEY[key], y, "text-anchor": "start", "dominant-baseline": "central", fill: theme.muted });
      label.textContent = entry.name;
      group.append(label);
      x += KEY[key] + labelWidth(entry.name) + BETWEEN;
    }
    return group;
  };
}

function frame(theme: ChartTheme, available: number, axisTitle: string, entries: LegendEntry[], options: Plot.PlotOptions): Plot.PlotOptions {
  const { width, height } = figureSize(available);
  const marginTop = topMargin(width, axisTitle, entries);
  return {
    width,
    height: height + marginTop - 36,
    marginTop,
    marginRight: MARGIN.right,
    marginBottom: MARGIN.bottom,
    marginLeft: MARGIN.left,
    style: { color: theme.ink, background: "transparent", fontFamily: FONT, fontSize: "12px", overflow: "visible" },
    ...options,
    marks: [...(options.marks ?? []), entries.length > 0 ? legend(theme, entries) : null],
  };
}

const tip = (theme: ChartTheme): Plot.TipOptions => ({ fill: theme.surface, stroke: theme.line, fontSize: 12, lineHeight: 1.35, textPadding: 9 });

function axes(theme: ChartTheme, x: Plot.AxisXOptions, y: Plot.AxisYOptions): Plot.Markish[] {
  return [
    Plot.gridY({ ticks: 6, stroke: theme.grid, strokeOpacity: 1 }),
    Plot.axisX({ tickSize: 0, tickPadding: 8, color: theme.muted, labelAnchor: "center", labelArrow: "none", labelOffset: 38, ...x }),
    Plot.axisY({ ticks: 6, tickSize: 0, tickPadding: 8, color: theme.muted, labelArrow: "none", ...y }),
  ];
}

function wholeTicks(count: number, room: number): number[] {
  const step = [1, 2, 5, 10].find((s) => (room / count) * s >= 22) ?? 20;
  return Array.from({ length: count }, (_, i) => i).filter((i) => i % step === 0);
}

/** ΔG between neighbouring states: one dot with its error bar per estimator, between the two states. */
export function stepPlot(points: StepPoint[], unit: EnergyUnit, decimals: number, theme: ChartTheme, available: number): Plot.PlotOptions {
  const present = ESTIMATORS.filter((name) => points.some((p) => p.estimator === name));
  const states = Math.max(...points.map((p) => p.to)) + 1;
  const plotWidth = figureSize(available).width - MARGIN.left - MARGIN.right;
  // The dots of one step sit 12 px apart, closer where many steps share the axis.
  const apart = (Math.min(12, (plotWidth / (states - 1)) * 0.28) / plotWidth) * (states - 1);
  const rows = points.map((p) => ({
    ...p,
    x: (p.from + p.to) / 2 + (present.indexOf(p.estimator) - (present.length - 1) / 2) * apart,
    color: theme.series[ESTIMATORS.indexOf(p.estimator)],
    title: `${p.estimator} · λ ${p.fromLambda} → ${p.toLambda}\n${formatEstimate({ deltaF: p.deltaG, dDeltaF: p.error }, decimals)} ${unit}`,
  }));
  const values = points.map((p) => p.deltaG).filter(Number.isFinite);
  const title = `ΔG (${unit})`;
  const entries = present.map((name) => ({ name, color: theme.series[ESTIMATORS.indexOf(name)] }));
  return frame(theme, available, title, entries, {
    x: { domain: [0, states - 1] },
    y: { nice: true },
    marks: [
      ...axes(theme, { ticks: wholeTicks(states, plotWidth), tickFormat: (d: number) => String(d), label: "state" }, { label: title }),
      Math.min(...values) < 0 && Math.max(...values) > 0 ? Plot.ruleY([0], { stroke: theme.axis }) : null,
      Plot.ruleX(
        rows.filter((r) => Number.isFinite(r.error)),
        { x: "x", y1: (r) => r.deltaG - r.error, y2: (r) => r.deltaG + r.error, stroke: (r) => r.color, strokeWidth: 1.5 },
      ),
      Plot.dot(rows, { x: "x", y: "deltaG", r: 4, fill: (r) => r.color, stroke: theme.surface, strokeWidth: 1.5, title: "title", tip: tip(theme) }),
    ],
  });
}

/** Top of the colour scale of an overlap matrix: the largest overlap rounded up to 0.25, 0.5 or 1. */
export function overlapCeiling(values: number[]): number {
  const largest = Math.max(0, ...values.filter(Number.isFinite));
  return largest <= 0.25 ? 0.25 : largest <= 0.5 ? 0.5 : 1;
}

/** The colour ramp of the overlap matrix with its values, right of the matrix. */
function ramp(theme: ChartTheme, ceiling: number): Plot.RenderFunction {
  return (_index, scales, _values, dimensions, context) => {
    const color = scales.color as (value: number) => string;
    const group = element(context, "g", { "aria-label": "colour scale" });
    const top = dimensions.marginTop + 1;
    const height = dimensions.height - dimensions.marginTop - dimensions.marginBottom - 2;
    const x = dimensions.width - dimensions.marginRight + 24;
    const parts = 60;
    for (let i = 0; i < parts; i++) {
      // The scale follows the square root of the overlap: equal steps along the ramp are equal steps of it.
      const value = ((i + 0.5) / parts) ** 2 * ceiling;
      group.append(element(context, "rect", { x, y: top + height - ((i + 1) * height) / parts, width: 10, height: height / parts + 0.6, fill: color(value) }));
    }
    group.append(element(context, "rect", { x, y: top, width: 10, height, fill: "none", stroke: theme.line }));
    for (const value of [0, 0.03, 0.1, 0.25, 0.5, 1].filter((v) => v <= ceiling)) {
      const label = element(context, "text", { x: x + 16, y: top + height - Math.sqrt(value / ceiling) * height, "text-anchor": "start", "dominant-baseline": "central", fill: theme.muted });
      label.textContent = String(value);
      group.append(label);
    }
    const title = element(context, "text", { x: x + 5, y: top - 14, "text-anchor": "middle", fill: theme.muted });
    title.textContent = "overlap";
    group.append(title);
    return group;
  };
}

/** The MBAR overlap matrix: one hue, stronger where the overlap is larger, numbers while they fit. */
export function overlapPlot(cells: OverlapCell[], names: string[], theme: ChartTheme, available: number): Plot.PlotOptions {
  const k = names.length;
  const index = Array.from({ length: k }, (_, i) => i);
  const ceiling = overlapCeiling(cells.map((c) => c.value));
  const rows = cells.map((c) => ({ ...c, title: `λ ${names[c.row]} in λ ${names[c.column]}\noverlap ${c.value.toFixed(3)}` }));
  // A square matrix in the middle of the frame, the colour scale to its right.
  const { width, height } = figureSize(available);
  const top = 46;
  const bottom = 14;
  const side = Math.min(height - top - bottom, width - 150);
  const left = (width - side) / 2 - 20;
  const cell = side / k;
  // Where along the ramp a cell sits decides whether its number is written in the light or the dark ink.
  const strong = (value: number) => Math.sqrt(Math.min(1, value / ceiling)) > (theme.dark ? 0.6 : 0.55);
  const labelled = cell >= 26 ? rows.filter((c) => c.value >= 0.005) : [];
  const text = (some: typeof rows, fill: string) => Plot.text(some, { x: "column", y: "row", text: (c) => c.value.toFixed(2), fill, fontSize: cell >= 40 ? 12 : 10, pointerEvents: "none" });
  return {
    width,
    height: top + side + bottom,
    marginTop: top,
    marginBottom: bottom,
    marginLeft: left,
    marginRight: width - side - left,
    padding: 0,
    style: { color: theme.ink, background: "transparent", fontFamily: FONT, fontSize: "12px", overflow: "visible" },
    x: { domain: index },
    y: { domain: index },
    color: { type: "sqrt", domain: [0, ceiling], range: [theme.rampLow, theme.rampHigh], clamp: true },
    marks: [
      Plot.axisX({ anchor: "top", ticks: wholeTicks(k, side), tickSize: 0, color: theme.muted, label: "state", labelAnchor: "center", labelArrow: "none" }),
      Plot.axisY({ ticks: wholeTicks(k, side), tickSize: 0, color: theme.muted, label: null }),
      Plot.cell(rows, { x: "column", y: "row", fill: "value", inset: 1, rx: 3, title: "title", tip: tip(theme) }),
      text(labelled.filter((c) => !strong(c.value)), theme.ink),
      text(labelled.filter((c) => strong(c.value)), theme.dark ? "#0b0b0b" : "#ffffff"),
      ramp(theme, ceiling),
    ],
  };
}

/** ⟨dH/dλ⟩ along λ for every component that changes; the area under a curve is its part of the TI result. */
export function dhdlPlot(points: DhdlPoint[], unit: EnergyUnit, decimals: number, theme: ChartTheme, available: number): Plot.PlotOptions {
  const components = [...new Set(points.map((p) => p.component))];
  const color = (component: string) => theme.series[components.indexOf(component) % theme.series.length];
  const rows = points.map((p) => ({ ...p, color: color(p.component), title: `${p.component} = ${p.lambda}\n${formatEstimate({ deltaF: p.mean, dDeltaF: p.sem }, decimals)} ${unit}` }));
  const title = `⟨dH/dλ⟩ (${unit})`;
  const entries = components.length > 1 ? components.map((name) => ({ name, color: color(name) })) : [];
  return frame(theme, available, title, entries, {
    y: { nice: true },
    marks: [
      ...axes(theme, { ticks: 6, label: "λ" }, { label: title }),
      Plot.ruleY([0], { stroke: theme.axis }),
      Plot.areaY(rows, { x: "lambda", y: "mean", z: "component", fill: (r) => r.color, fillOpacity: 0.1 }),
      Plot.line(rows, { x: "lambda", y: "mean", z: "component", stroke: (r) => r.color, strokeWidth: 2 }),
      Plot.ruleX(rows, { x: "lambda", y1: (r) => r.mean - r.sem, y2: (r) => r.mean + r.sem, stroke: (r) => r.color, strokeWidth: 1.5 }),
      Plot.dot(rows, { x: "lambda", y: "mean", r: 4, fill: (r) => r.color, stroke: theme.surface, strokeWidth: 1.5, title: "title", tip: tip(theme) }),
    ],
  });
}

/** ΔG from the first and from the last part of every window, against the value from all rows. */
export function convergencePlot(rows: ConvergenceRow[], all: Estimate, unit: EnergyUnit, decimals: number, theme: ChartTheme, available: number): Plot.PlotOptions {
  const [forward, backward] = theme.series;
  const band = (value: "forward" | "backward", error: "forwardError" | "backwardError", fill: string) =>
    Plot.areaY(
      rows.filter((r) => Number.isFinite(r[error])),
      { x: "percent", y1: (r) => r[value] - r[error], y2: (r) => r[value] + r[error], fill, fillOpacity: 0.12 },
    );
  const series = (value: "forward" | "backward", stroke: string) => [
    Plot.line(rows, { x: "percent", y: value, stroke, strokeWidth: 2 }),
    Plot.dot(rows, { x: "percent", y: value, r: 4, fill: stroke, stroke: theme.surface, strokeWidth: 1.5 }),
  ];
  const told = (r: ConvergenceRow) =>
    `${r.percent} % of every window\nforward ${formatEstimate({ deltaF: r.forward, dDeltaF: r.forwardError }, decimals)}\nbackward ${formatEstimate({ deltaF: r.backward, dDeltaF: r.backwardError }, decimals)} ${unit}`;
  const title = `ΔG (${unit})`;
  const entries: LegendEntry[] = [
    { name: "forward", color: forward },
    { name: "backward", color: backward },
    { name: `all rows ${formatNumber(all.deltaF, decimals)}`, color: theme.muted, key: "dash" },
  ];
  const narrow = figureSize(available).width < 420;
  return frame(theme, available, title, entries, {
    x: { domain: [5, 105] },
    y: { nice: true },
    marks: [
      ...axes(theme, { ticks: rows.map((r) => r.percent).filter((_, i) => !narrow || i % 2 === 1), tickFormat: (d: number) => `${d}%`, label: "part of every window used" }, { label: title }),
      band("forward", "forwardError", forward),
      band("backward", "backwardError", backward),
      Plot.ruleY([all.deltaF], { stroke: theme.muted, strokeWidth: 1.5, strokeDasharray: "6 4" }),
      ...series("forward", forward),
      ...series("backward", backward),
      Plot.ruleX(rows, Plot.pointerX({ x: "percent", stroke: theme.axis })),
      Plot.tip(rows, Plot.pointerX({ x: "percent", y: (r: ConvergenceRow) => (r.forward + r.backward) / 2, title: told, ...tip(theme) })),
    ],
  });
}
