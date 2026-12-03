import { describe, expect, it } from "vitest";
import { movements, registerAt, registerTotals, totalsByCategory, type AssetFacts } from "../../../src/domain/reports/asset-report.js";
import { summarizeDisposals } from "../../../src/domain/reports/disposal-summary.js";
import { forecast, type ForecastAsset } from "../../../src/domain/reports/forecast.js";
import { terms } from "../support/test-data.js";

function facts(overrides: Partial<AssetFacts>): AssetFacts {
  return {
    assetId: 1,
    number: "FA-001",
    description: "Laptop",
    categoryId: 1,
    cost: 12_000,
    registeredIn: "2026-01",
    disposedIn: null,
    chargedBefore: 0,
    chargedWithin: 0,
    ...overrides,
  };
}

describe("the asset register", () => {
  it("shows cost, accumulated depreciation and book value", () => {
    const lines = registerAt("2026-03", [facts({ chargedBefore: 2_000, chargedWithin: 1_000 })]);
    expect(lines).toEqual([
      { assetId: 1, number: "FA-001", description: "Laptop", categoryId: 1, cost: 12_000, accumulated: 3_000, bookValue: 9_000 },
    ]);
  });

  it("leaves out assets registered later or disposed of by then", () => {
    const all = [
      facts({ assetId: 1, registeredIn: "2026-04" }),
      facts({ assetId: 2, disposedIn: "2026-03" }),
      facts({ assetId: 3, disposedIn: "2026-04" }),
      facts({ assetId: 4, registeredIn: "2026-03" }),
    ];
    expect(registerAt("2026-03", all).map((line) => line.assetId)).toEqual([3, 4]);
  });

  it("is totalled overall and per category", () => {
    const lines = registerAt("2026-03", [
      facts({ cost: 100.1, chargedWithin: 10.05 }),
      facts({ cost: 200.2, chargedWithin: 20.05 }),
      facts({ categoryId: 2, cost: 50 }),
    ]);
    expect(registerTotals(lines)).toEqual({ assets: 3, cost: 350.3, accumulated: 30.1, bookValue: 320.2 });
    expect(totalsByCategory(lines)).toEqual([
      { categoryId: 1, assets: 2, cost: 300.3, accumulated: 30.1, bookValue: 270.2 },
      { categoryId: 2, assets: 1, cost: 50, accumulated: 0, bookValue: 50 },
    ]);
    expect(registerTotals([])).toEqual({ assets: 0, cost: 0, accumulated: 0, bookValue: 0 });
  });
});

describe("the movements", () => {
  it("lead from the opening to the closing figures", () => {
    const [result] = movements("2026-02", "2026-03", [
      facts({ cost: 10_000, chargedBefore: 500, chargedWithin: 1_000 }),
      facts({ cost: 4_000, registeredIn: "2026-03", chargedWithin: 100 }),
      facts({ cost: 6_000, disposedIn: "2026-02", chargedBefore: 300, chargedWithin: 150 }),
    ]);
    expect(result).toEqual({
      categoryId: 1,
      cost: { opening: 16_000, additions: 4_000, disposals: 6_000, closing: 14_000 },
      depreciation: { opening: 800, additions: 1_250, disposals: 450, closing: 1_600 },
      openingBookValue: 15_200,
      closingBookValue: 12_400,
    });
  });

  it("leave out what was disposed of before and what came after", () => {
    expect(movements("2026-02", "2026-03", [facts({ disposedIn: "2026-01" }), facts({ registeredIn: "2026-04" })])).toEqual([]);
  });

  it("show an asset bought and disposed of in between on both sides", () => {
    const [result] = movements("2026-02", "2026-04", [facts({ registeredIn: "2026-02", disposedIn: "2026-03", chargedWithin: 900 })]);
    expect(result?.cost).toEqual({ opening: 0, additions: 12_000, disposals: 12_000, closing: 0 });
    expect(result?.depreciation).toEqual({ opening: 0, additions: 900, disposals: 900, closing: 0 });
  });

  it("keep an asset disposed of after the last month", () => {
    const [result] = movements("2026-02", "2026-03", [facts({ disposedIn: "2026-04" })]);
    expect(result?.cost).toEqual({ opening: 12_000, additions: 0, disposals: 0, closing: 12_000 });
  });
});

describe("the forecast", () => {
  const item = (overrides: Partial<ForecastAsset> = {}): ForecastAsset => ({
    categoryId: 1,
    terms: terms(),
    accumulated: 2_000,
    registeredIn: "2026-01",
    ...overrides,
  });

  it("lists the charges of the coming months", () => {
    const result = forecast([item(), item({ categoryId: 2, terms: terms({ cost: 24_000 }), accumulated: 4_000 })], "2026-03", 3);
    expect(result).toEqual({
      months: ["2026-03", "2026-04", "2026-05"],
      amounts: [3_000, 3_000, 3_000],
      total: 9_000,
      categories: [
        { categoryId: 1, amounts: [1_000, 1_000, 1_000], total: 3_000 },
        { categoryId: 2, amounts: [2_000, 2_000, 2_000], total: 6_000 },
      ],
    });
  });

  it("puts missed months in the first one", () => {
    expect(forecast([item({ accumulated: 0 })], "2026-03", 2).amounts).toEqual([3_000, 1_000]);
  });

  it("ends when the asset is fully depreciated", () => {
    expect(forecast([item({ accumulated: 11_000 })], "2026-12", 3).amounts).toEqual([1_000, 0, 0]);
  });

  it("starts an asset in the month it is registered", () => {
    expect(forecast([item({ accumulated: 0, registeredIn: "2026-04" })], "2026-03", 3).amounts).toEqual([0, 4_000, 1_000]);
  });

  it("is empty without assets", () => {
    expect(forecast([], "2026-12", 2)).toEqual({ months: ["2026-12", "2027-01"], amounts: [0, 0], total: 0, categories: [] });
  });
});

describe("the disposals summary", () => {
  it("keeps gains and losses apart, overall and per kind", () => {
    const result = summarizeDisposals([
      { kind: "Sold", proceeds: 5_000, bookValue: 4_000, gainOrLoss: 1_000 },
      { kind: "Sold", proceeds: 2_000, bookValue: 2_500, gainOrLoss: -500 },
      { kind: "Lost", proceeds: 0, bookValue: 800, gainOrLoss: -800 },
    ]);
    expect(result).toEqual({
      assets: 3,
      proceeds: 7_000,
      bookValue: 7_300,
      gains: 1_000,
      losses: 1_300,
      net: -300,
      kinds: [
        { kind: "Lost", assets: 1, proceeds: 0, bookValue: 800, gains: 0, losses: 800, net: -800 },
        { kind: "Sold", assets: 2, proceeds: 7_000, bookValue: 6_500, gains: 1_000, losses: 500, net: 500 },
      ],
    });
  });

  it("is all zero without disposals", () => {
    expect(summarizeDisposals([])).toEqual({ assets: 0, proceeds: 0, bookValue: 0, gains: 0, losses: 0, net: 0, kinds: [] });
  });
});
