import { describe, expect, it } from "vitest";

import { interleave } from "@/lib/shop/mix";

describe("interleave", () => {
  it("takes from each list in turn, up to the limit", () => {
    expect(interleave([["w1", "w2", "w3"], ["m1", "m2", "m3"]], 4)).toEqual(["w1", "m1", "w2", "m2"]);
  });

  it("fills from the longer list when one runs out", () => {
    expect(interleave([["w1", "w2", "w3", "w4"], ["m1"]], 4)).toEqual(["w1", "m1", "w2", "w3"]);
    expect(interleave([[], ["m1", "m2"]])).toEqual(["m1", "m2"]);
    expect(interleave([])).toEqual([]);
  });
});
