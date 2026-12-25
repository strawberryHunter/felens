/** The page a build of FELens may run inside (a claude.ai artifact): it saves files for the page, after asking the viewer. */
export interface Host {
  use(name: string): Promise<unknown>;
}

interface HostSaver {
  save(request: { filename: string; data: Blob }): Promise<unknown>;
}

/**
 * Saves a file through the host page. Resolves "saved", or "declined" when the viewer said no;
 * rejects with a message that can be shown when the host cannot save here or refuses the file.
 */
export async function saveThroughHost(host: Host, filename: string, data: Blob): Promise<"saved" | "declined"> {
  const saver = (await host.use("downloads")) as HostSaver | null;
  if (!saver) throw new Error("Files cannot be saved from this view. Open the page in a browser tab of its own.");
  try {
    await saver.save({ filename, data });
  } catch (error) {
    const { code, message } = (error ?? {}) as { code?: string; message?: string };
    if (code === "declined") return "declined";
    throw new Error(`${filename} was not saved: ${message || code || String(error)}`);
  }
  return "saved";
}
