import { saveThroughHost, type Host } from "./lib/hostSave";
import { inputKind, type PickedFile } from "./lib/readInput";

const EMPTY = new Blob([]);

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function walk(entry: FileSystemEntry, out: PickedFile[]): Promise<void> {
  const path = entry.fullPath.replace(/^\//, "");
  if (entry.isFile) {
    // Only .xvg, .edr and AMBER output files are opened: a run folder also holds trajectories of many gigabytes.
    const blob = inputKind(entry.name) === "other" ? EMPTY : await fileOf(entry as FileSystemFileEntry);
    out.push({ name: entry.name, path, blob });
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      // readEntries hands over a folder in parts; an empty part means the end.
      const part = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (part.length === 0) break;
      for (const child of part) await walk(child, out);
    }
  }
}

/** The files of a drop; folders are walked through. Call it inside the drop handler: the entries are gone afterwards. */
export function pickedFromDrop(transfer: DataTransfer): Promise<PickedFile[]> {
  const entries: FileSystemEntry[] = [];
  for (const item of Array.from(transfer.items)) {
    const entry = item.kind === "file" && typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
  }
  if (entries.length === 0) return Promise.resolve(pickedFromInput(transfer.files));
  return (async () => {
    const out: PickedFile[] = [];
    for (const entry of entries) await walk(entry, out);
    return out;
  })();
}

/** The files of a file or folder dialog. */
export function pickedFromInput(files: FileList): PickedFile[] {
  return Array.from(files).map((file) => ({ name: file.name, path: file.webkitRelativePath || file.name, blob: inputKind(file.name) === "other" ? EMPTY : file }));
}

interface SampleManifest {
  root: string;
  files: string[];
}

/** The files of a sample that ships with the page. */
export async function pickedFromSample(folder: string): Promise<PickedFile[]> {
  const get = async (url: string): Promise<Response> => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The sample could not be fetched: ${url} answered ${response.status}.`);
    return response;
  };
  const manifest = (await (await get(`${folder}/manifest.json`)).json()) as SampleManifest;
  return Promise.all(
    manifest.files.map(async (file) => ({ name: file.split("/").pop() ?? file, path: `${manifest.root}/${file}`, blob: await (await get(`${folder}/${file}`)).blob() })),
  );
}

/**
 * Hands a file to the user: as a browser download, or through the host page where FELens runs
 * inside one that does not let pages download by themselves. Rejects with a message to show.
 */
export async function download(name: string, blob: Blob): Promise<void> {
  const host = (window as Window & { claude?: Host }).claude;
  if (host) {
    await saveThroughHost(host, name, blob);
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function svgText(svg: SVGSVGElement): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return new XMLSerializer().serializeToString(copy);
}

export function svgBlob(svg: SVGSVGElement): Blob {
  return new Blob([svgText(svg)], { type: "image/svg+xml" });
}

/** The figure as a PNG on the given background, `scale` pixels per SVG unit. */
export async function pngBlob(svg: SVGSVGElement, background: string, scale = 3): Promise<Blob> {
  const width = svg.viewBox.baseVal.width || svg.clientWidth;
  const height = svg.viewBox.baseVal.height || svg.clientHeight;
  const image = new Image();
  const url = URL.createObjectURL(svgBlob(svg));
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The figure could not be drawn for the PNG."));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser gave no canvas to draw the PNG on.");
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The PNG could not be written."))), "image/png"));
}
