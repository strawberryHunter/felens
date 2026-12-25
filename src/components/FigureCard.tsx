import * as Plot from "@observablehq/plot";
import { BarChart3, Download, Table2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FigureTable } from "../lib/figureData";
import { formatNumber, toCsv } from "../lib/format";
import { download, pngBlob, svgBlob } from "../pick";
import { Card, cx, IconButton } from "./ui";

/** Builds a figure for the width it will be shown at, in px. */
export type FigureBuilder = (width: number) => Plot.PlotOptions;

/** Draws the figure at the width of its place; `onSvg` hands out the element for the downloads. */
function PlotFigure({ build, label, onSvg }: { build: FigureBuilder; label: string; onSvg: (svg: SVGSVGElement | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const place = host.current;
    if (!place) return;
    // Steps of 10 px: the figure is not drawn again for every pixel while a window is resized.
    const measure = () => setWidth(Math.round(place.clientWidth / 10) * 10);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(place);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (width === 0) return;
    const figure = Plot.plot({ ...build(width), ariaLabel: label });
    host.current?.replaceChildren(figure);
    onSvg(figure instanceof SVGSVGElement ? figure : figure.querySelector("svg"));
    return () => {
      figure.remove();
      onSvg(null);
    };
  }, [build, width, label, onSvg]);
  return <div ref={host} className="figure-host mx-auto max-w-[640px]" />;
}

/** The numbers of a figure as a table. Whole numbers are written as they are, others with `decimals`. */
export function DataTable({ table, decimals }: { table: FigureTable; decimals: number }) {
  return (
    <table className="w-full border-separate border-spacing-0 text-[12.5px]">
      <thead>
        <tr>
          {table.columns.map((column, i) => (
            <th key={i} className={cx("sticky top-0 border-b border-line bg-surface px-2.5 py-1.5 font-medium text-muted", i === 0 ? "text-left" : "text-right")}>
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, r) => (
          <tr key={r} className="hover:bg-raised/60">
            {row.map((cell, i) => (
              <td key={i} className={cx("border-b border-line/60 px-2.5 py-1 tabular-nums text-ink", i === 0 ? "text-left" : "text-right")}>
                {typeof cell === "string" ? cell : Number.isInteger(cell) ? String(cell) : formatNumber(cell, decimals)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SmallButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
    >
      <Download className="size-3.5" />
      {children}
    </button>
  );
}

/**
 * One figure with its title, a line on how to read it, its table twin and its downloads.
 * Without `build` the card says why there is nothing to draw.
 */
export function FigureCard({
  title,
  caption,
  build,
  table,
  decimals,
  fileName,
  background,
  controls,
  empty,
  stale,
}: {
  title: string;
  caption: string;
  build: FigureBuilder | null;
  table: FigureTable | null;
  decimals: number;
  fileName: string;
  background: string;
  controls?: ReactNode;
  empty?: string;
  stale?: boolean;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const [failure, setFailure] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const [onSvg] = useState(() => (drawn: SVGSVGElement | null) => {
    svg.current = drawn;
  });
  const save = (name: string, file: () => Promise<Blob> | Blob) => {
    setFailure(null);
    Promise.resolve()
      .then(file)
      .then((blob) => download(name, blob))
      .catch((error: unknown) => setFailure(error instanceof Error ? error.message : String(error)));
  };
  return (
    <Card className="flex min-w-0 flex-col p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="mr-auto text-[14px] font-semibold tracking-tight text-ink">{title}</h3>
        {controls}
        {build && table && (
          <div className="-mr-1 flex items-center">
            {view === "chart" ? (
              <>
                <SmallButton onClick={() => svg.current && save(`${fileName}.svg`, () => svgBlob(svg.current!))}>SVG</SmallButton>
                <SmallButton onClick={() => svg.current && save(`${fileName}.png`, () => pngBlob(svg.current!, background))}>PNG</SmallButton>
              </>
            ) : (
              <SmallButton onClick={() => save(`${fileName}.csv`, () => new Blob([toCsv(table.columns, table.rows)], { type: "text/csv" }))}>CSV</SmallButton>
            )}
            <IconButton label={view === "chart" ? "Show the numbers as a table" : "Show the figure"} onClick={() => setView(view === "chart" ? "table" : "chart")} className="size-7">
              {view === "chart" ? <Table2 className="size-4" /> : <BarChart3 className="size-4" />}
            </IconButton>
          </div>
        )}
      </div>
      <p className="mt-1 text-[12.5px] leading-snug text-muted">{caption}</p>
      {failure && (
        <p role="alert" className="mt-1 text-[12.5px] text-warn">
          {failure}
        </p>
      )}
      <div className={cx("mt-3 flex-1 transition-opacity", stale && "opacity-50")}>
        {!build || !table ? (
          <div className="grid h-full min-h-[240px] place-items-center rounded-xl bg-raised/50 px-6 text-center text-[13px] leading-relaxed text-muted">{empty ?? "Nothing to draw."}</div>
        ) : view === "chart" ? (
          <PlotFigure build={build} label={title} onSvg={onSvg} />
        ) : (
          <div className="max-h-[380px] overflow-auto rounded-lg border border-line">
            <DataTable table={table} decimals={decimals} />
          </div>
        )}
      </div>
    </Card>
  );
}
