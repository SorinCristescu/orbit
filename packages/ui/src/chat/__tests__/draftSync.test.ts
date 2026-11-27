import { describe, expect, it } from "vitest";
import { DraftSync } from "../draftSync";

describe("DraftSync", () => {
  it("ignores the late echo of an older push, so the box never rolls back", () => {
    const sync = new DraftSync("");
    sync.pushed("Bună ziua.");
    sync.pushed("Bună ziua. Prima propoziție.");
    // The server delivers the first save after the second was already sent.
    expect(sync.remote("Bună ziua.")).toBe(false);
    expect(sync.remote("Bună ziua. Prima propoziție.")).toBe(false);
  });

  it("accepts an edit made on another device", () => {
    const sync = new DraftSync("");
    sync.pushed("salut");
    expect(sync.remote("salut")).toBe(false);
    expect(sync.remote("salut de pe telefon")).toBe(true);
    expect(sync.shouldPush("salut de pe telefon")).toBe(false);
  });

  it("pushes only what the server has not seen", () => {
    const sync = new DraftSync("a");
    expect(sync.shouldPush("a")).toBe(false);
    expect(sync.shouldPush("ab")).toBe(true);
    sync.pushed("ab");
    expect(sync.shouldPush("ab")).toBe(false);
  });

  it("while held, neither pushes nor lets a remote draft replace the box", () => {
    const sync = new DraftSync("");
    sync.hold(true);
    expect(sync.shouldPush("dictare în curs")).toBe(false);
    expect(sync.remote("altceva")).toBe(false);
    sync.hold(false);
    expect(sync.shouldPush("dictare în curs")).toBe(true);
  });
});
