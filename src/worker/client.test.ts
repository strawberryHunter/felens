import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Session } from "../lib/session";
import { AnalysisClient, type WorkerLike } from "./client";
import { serve, type Envelope } from "./protocol";

const fixture = (i: number) => readFileSync(new URL(`../lib/__fixtures__/benzene-coulomb/${i}.xvg`, import.meta.url), "utf8");
const files = [0, 1, 2].map((i) => ({ name: "dhdl.xvg", path: `Coulomb/000${i}/dhdl.xvg`, blob: new Blob([fixture(i)]) }));
const options = { thin: false, removeBurnin: false };

/** A worker that answers like the real one, a moment later. */
function workingWorker(): WorkerLike {
  const ask = serve(new Session(), (message) => worker.onmessage?.({ data: message }));
  const worker: WorkerLike = { onmessage: null, onerror: null, postMessage: (message: Envelope) => ask(message) };
  return worker;
}

describe("AnalysisClient", () => {
  it("settles every request with the reply of the worker", async () => {
    const client = new AnalysisClient(workingWorker);
    expect(client.place).toBe("worker");
    const seen: number[] = [];
    const loaded = await client.open(files, false, (done, total) => seen.push(done / total));
    expect(loaded!.legs[0].files).toBe(3);
    expect([seen[0], seen[seen.length - 1]]).toEqual([0, 1]);
    const analysis = await client.analyze("leg1", options);
    expect(analysis.mbar!.steps).toHaveLength(2);
    await expect(client.analyze("leg9", options)).rejects.toThrow('No leg "leg9" is open');
    await client.close();
    await expect(client.analyze("leg1", options)).rejects.toThrow('No leg "leg1" is open (open: none)');
  });

  it("gives nothing for files that were closed while they were being read", async () => {
    const client = new AnalysisClient(workingWorker);
    await client.open(files.slice(0, 2), false);
    const adding = client.open(files.slice(2), true);
    const closing = client.close();
    expect(await adding).toBeNull();
    await closing;
    // What is opened afterwards is there as usual, without the files of before.
    expect((await client.open(files.slice(2), true))!.legs[0].files).toBe(1);
  });

  it("works on the page when no worker can be started", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const client = new AnalysisClient(() => {
      throw new Error("workers are not allowed here");
    });
    expect(client.place).toBe("page");
    expect((await client.open(files, false))!.legs[0].label).toBe("Coulomb");
    expect(await client.convergence("leg1", "TI", options)).toHaveLength(10);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("does what was asked on the page when the worker never starts", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const silent: WorkerLike = { onmessage: null, onerror: null, postMessage: () => undefined, terminate: vi.fn() };
    const client = new AnalysisClient(() => silent);
    const loaded = client.open(files, false);
    const analysed = client.analyze("leg1", options);
    silent.onerror?.({ message: "blocked" });
    expect((await loaded)!.legs).toHaveLength(1);
    expect((await analysed).ti!.steps).toHaveLength(2);
    expect(client.place).toBe("page");
    expect(silent.terminate).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("rejects what is waiting when a worker that had answered breaks", async () => {
    const worker = workingWorker();
    const post = worker.postMessage;
    const client = new AnalysisClient(() => worker);
    await client.open(files, false);
    worker.postMessage = () => undefined; // the next request is never answered
    const lost = client.analyze("leg1", options);
    worker.onerror?.({ message: "out of memory" });
    await expect(lost).rejects.toThrow("The analysis stopped: out of memory. Open the files again.");
    worker.postMessage = post;
    expect(client.place).toBe("worker");
  });
});
