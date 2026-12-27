import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { LegAnalysis } from "../lib/analysis";
import type { ConvergencePoint } from "../lib/convergence";
import { Session, type Loaded } from "../lib/session";
import { answer, serve, type Message } from "./protocol";

const fixture = (i: number) => readFileSync(new URL(`../lib/__fixtures__/benzene-coulomb/${i}.xvg`, import.meta.url), "utf8");
const files = [0, 1, 2, 3, 4].map((i) => ({ name: "dhdl.xvg", path: `Coulomb/000${i}/dhdl.xvg`, blob: new Blob([fixture(i)]) }));
const options = { thin: false, removeBurnin: false };

describe("answer", () => {
  it("opens, analyses, follows the convergence and closes, each under the id of its request", async () => {
    const session = new Session();
    const opened = await answer(session, { id: 1, request: { kind: "open", files, append: false } });
    expect(opened.ok && (opened.result as Loaded).legs.map((l) => l.label)).toEqual(["Coulomb"]);
    const analysed = await answer(session, { id: 2, request: { kind: "analyze", legId: "leg1", options } });
    expect(analysed.id).toBe(2);
    expect(analysed.ok && (analysed.result as LegAnalysis).mbar!.steps).toHaveLength(4);
    const followed = await answer(session, { id: 3, request: { kind: "convergence", legId: "leg1", estimator: "BAR", options } });
    expect(followed.ok && (followed.result as ConvergencePoint[])).toHaveLength(10);
    expect(await answer(session, { id: 4, request: { kind: "close" } })).toEqual({ id: 4, ok: true, result: undefined });
    expect((await answer(session, { id: 5, request: { kind: "analyze", legId: "leg1", options } })).ok).toBe(false);
  });

  it("answers a failed request with the message", async () => {
    const reply = await answer(new Session(), { id: 9, request: { kind: "analyze", legId: "leg1", options } });
    expect(reply).toEqual({ id: 9, ok: false, error: 'No leg "leg1" is open (open: none).' });
  });

  it("says what to do when the memory is full", async () => {
    const session = new Session();
    session.analyze = () => {
      throw new RangeError("Array buffer allocation failed");
    };
    const reply = await answer(session, { id: 9, request: { kind: "analyze", legId: "leg1", options } });
    expect(!reply.ok && reply.error).toMatch(/^The browser ran out of memory .* one leg at a time\.$/);
  });
});

describe("serve", () => {
  it("answers one request after the other, and tells how far the reading is", async () => {
    const messages: Message[] = [];
    await new Promise<void>((done) => {
      const ask = serve(new Session(), (message) => {
        messages.push(message);
        if ("ok" in message && message.id === 3) done();
      });
      // The leg is asked for before the files it is in are read.
      ask({ id: 1, request: { kind: "open", files, append: false } });
      ask({ id: 2, request: { kind: "analyze", legId: "leg1", options } });
      ask({ id: 3, request: { kind: "close" } });
    });
    const replies = messages.filter((message) => "ok" in message);
    expect(replies.map((reply) => [reply.id, "ok" in reply && reply.ok])).toEqual([[1, true], [2, true], [3, true]]);
    const total = files.reduce((n, file) => n + file.blob.size, 0);
    expect(messages[0]).toEqual({ id: 1, done: 0, total });
    expect(messages.filter((message) => "done" in message).every((message) => message.id === 1)).toBe(true);
  });

  it("says so when a result cannot be handed over, and goes on with the next request", async () => {
    const replies = await new Promise<Message[]>((done) => {
      const got: Message[] = [];
      const ask = serve(new Session(), (message) => {
        if ("done" in message) return;
        // As a browser that has no memory left for the copy of the result.
        if (message.ok && message.id === 1) throw new Error("Data cannot be cloned, out of memory.");
        if (got.push(message) === 2) done(got);
      });
      ask({ id: 1, request: { kind: "open", files, append: false } });
      ask({ id: 2, request: { kind: "analyze", legId: "leg1", options } });
    });
    expect(replies[0]).toMatchObject({ id: 1, ok: false, error: expect.stringContaining("The browser ran out of memory") });
    expect(replies[1]).toMatchObject({ id: 2, ok: true });
  });
});
