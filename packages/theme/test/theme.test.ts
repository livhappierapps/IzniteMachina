import { describe, expect, it } from "vitest";
import { checkLockedPairs, groupsOf, palette, theme } from "../src/index.ts";

describe("locked colour pairs", () => {
  it("flags purple without gold and pink without turquoise", () => {
    expect(checkLockedPairs([palette.purple])).toEqual(["purple used without gold"]);
    expect(checkLockedPairs([palette.pink, palette.gold])).toEqual(["pink used without turquoise"]);
    expect(checkLockedPairs([palette.purple, palette.gold, palette.pink, palette.turquoise])).toEqual([]);
  });

  it("every theme token group obeys the pairs", () => {
    for (const group of groupsOf(theme as unknown as Record<string, unknown>)) {
      expect(checkLockedPairs(group), JSON.stringify(group)).toEqual([]);
    }
  });
});
