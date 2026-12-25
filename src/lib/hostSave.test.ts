import { describe, expect, it } from "vitest";
import { saveThroughHost } from "./hostSave";

const blob = new Blob(["a,b\n"]);
const hostWith = (save: () => Promise<unknown>) => ({ use: async (name: string) => (name === "downloads" ? { save } : null) });

describe("saveThroughHost", () => {
  it("saves through the host and tells a refusal by the viewer from a failure", async () => {
    expect(await saveThroughHost(hostWith(async () => ({ status: "saved" })), "a.csv", blob)).toBe("saved");
    expect(await saveThroughHost(hostWith(() => Promise.reject({ code: "declined", message: "no" })), "a.csv", blob)).toBe("declined");
    await expect(saveThroughHost(hostWith(() => Promise.reject({ code: "rejected_extension", message: "extension not allowed" })), "a.xyz", blob)).rejects.toThrow("a.xyz was not saved: extension not allowed");
  });

  it("says so when the host cannot save in this view", async () => {
    await expect(saveThroughHost({ use: async () => null }, "a.csv", blob)).rejects.toThrow("Files cannot be saved from this view.");
  });
});
