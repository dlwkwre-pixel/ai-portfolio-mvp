import { describe, expect, it } from "vitest";
import {
  bandFor, buildingHeight, dimensionMeaning, isLimited, levelForScore, litWindows, towerHeight, weatherFor,
  MIN_HEIGHT, MAX_HEIGHT,
} from "./city-mapping";

describe("levelForScore (same cutoffs as the regime engine)", () => {
  it("maps boundaries", () => {
    expect(levelForScore(72)).toBe("risk-on");
    expect(levelForScore(71)).toBe("constructive");
    expect(levelForScore(57)).toBe("constructive");
    expect(levelForScore(56)).toBe("cautious");
    expect(levelForScore(42)).toBe("cautious");
    expect(levelForScore(41)).toBe("defensive");
    expect(levelForScore(27)).toBe("defensive");
    expect(levelForScore(26)).toBe("risk-off");
    expect(levelForScore(0)).toBe("risk-off");
  });
});

describe("bandFor (the card's bar colors)", () => {
  it("uses 65 / 45", () => {
    expect(bandFor(65)).toBe("favorable");
    expect(bandFor(64)).toBe("mixed");
    expect(bandFor(45)).toBe("mixed");
    expect(bandFor(44)).toBe("unfavorable");
  });
});

describe("heights", () => {
  it("keeps a minimum and grows with score", () => {
    expect(buildingHeight(0)).toBe(MIN_HEIGHT);
    expect(buildingHeight(100)).toBe(MAX_HEIGHT);
    expect(buildingHeight(-5)).toBe(MIN_HEIGHT);
    expect(buildingHeight(150)).toBe(MAX_HEIGHT);
    expect(buildingHeight(73)).toBeGreaterThan(buildingHeight(56));
    expect(towerHeight(62)).toBeGreaterThan(towerHeight(40));
  });
});

describe("litWindows", () => {
  it("lights exactly score% of windows, deterministically", () => {
    const a = litWindows(40, 73, 3);
    expect(a.filter(Boolean).length).toBe(Math.round(40 * 0.73));
    expect(litWindows(40, 73, 3)).toEqual(a);
    expect(litWindows(40, 0).filter(Boolean).length).toBe(0);
    expect(litWindows(40, 100).filter(Boolean).length).toBe(40);
  });
});

describe("weatherFor", () => {
  it("follows the overall level", () => {
    expect(weatherFor("risk-on")).toBe("clear");
    expect(weatherFor("constructive")).toBe("light-cloud");
    expect(weatherFor("cautious")).toBe("overcast");
    expect(weatherFor("defensive")).toBe("rain");
    expect(weatherFor("risk-off")).toBe("storm");
  });
});

describe("dimensionMeaning", () => {
  it("describes conditions, never the raw quantity", () => {
    expect(dimensionMeaning("inflation", 73)).toBe("Inflation conditions are favorable");
    expect(dimensionMeaning("volatility", 85)).toBe("Market stability is favorable");
    expect(dimensionMeaning("geopolitical", 30)).toBe("The geopolitical backdrop is unfavorable");
    expect(dimensionMeaning("macro", 56)).toMatch(/are mixed$/);
  });
});

describe("isLimited", () => {
  it("flags the geopolitical fallback", () => {
    expect(isLimited("geopolitical", { geopolitical: "Unavailable" })).toBe(true);
    expect(isLimited("geopolitical", { geopolitical: "16.3% of world events are conflict (2h) — about normal" })).toBe(false);
    expect(isLimited("macro", {}, "market-only")).toBe(true);
    expect(isLimited("growth", {}, "market-only")).toBe(false);
  });
});
