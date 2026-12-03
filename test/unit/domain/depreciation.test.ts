import { describe, expect, it } from "vitest";
import { nextMonth } from "../../../src/domain/common/months.js";
import { sum } from "../../../src/domain/common/numbers.js";
import {
  accumulatedBefore,
  accumulatedThrough,
  DepreciationMethods,
  depreciationSchedule,
  firstMonthShare,
  scheduledLine,
} from "../../../src/domain/depreciation/depreciation.js";
import { terms } from "../support/test-data.js";

describe("the share of the purchase month", () => {
  it.each([
    ["2026-01-01", 1],
    ["2026-01-31", 1 / 31],
    ["2026-04-16", 0.5],
    ["2026-02-15", 0.5],
    ["2028-02-15", 15 / 29],
  ])("for %s counts the purchase date itself", (date, share) => {
    expect(firstMonthShare(date)).toBeCloseTo(share, 12);
  });
});

describe("a straight-line schedule", () => {
  it("charges the same each month for an asset bought on the 1st", () => {
    const lines = depreciationSchedule(terms());
    expect(lines).toHaveLength(12);
    expect(lines.every((line) => line.charge === 1_000)).toBe(true);
    expect(lines[0]).toEqual({ month: "2026-01", openingValue: 12_000, charge: 1_000, accumulated: 1_000, bookValue: 11_000 });
    expect(lines[11]).toEqual({ month: "2026-12", openingValue: 1_000, charge: 1_000, accumulated: 12_000, bookValue: 0 });
  });

  it("prorates the first month by days and ends with a part month", () => {
    const lines = depreciationSchedule(terms({ purchaseDate: "2026-04-16" }));
    expect(lines).toHaveLength(13);
    expect([lines[0]?.charge, lines[1]?.charge, lines[12]?.charge]).toEqual([500, 1_000, 500]);
    expect([lines[0]?.month, lines[12]?.month]).toEqual(["2026-04", "2027-04"]);
  });

  it("charges one day for an asset bought on the last day of a month", () => {
    const lines = depreciationSchedule(terms({ purchaseDate: "2026-01-31" }));
    expect([lines[0]?.charge, lines[1]?.charge, lines[12]?.charge]).toEqual([32.26, 1_000, 967.74]);
  });

  it("stops at the residual value", () => {
    const lines = depreciationSchedule(terms({ residualValue: 3_000 }));
    expect(lines[0]?.charge).toBe(750);
    expect(lines.at(-1)?.bookValue).toBe(3_000);
  });

  it("spreads rounding over the life instead of leaving it to the end", () => {
    const lines = depreciationSchedule(terms({ cost: 1_000, lifeMonths: 36 }));
    expect(lines.slice(0, 5).map((line) => line.charge)).toEqual([27.78, 27.78, 27.77, 27.78, 27.78]);
    expect(lines.at(-1)?.charge).toBe(27.78);
    expect(sum(lines.map((line) => line.charge))).toBe(1_000);
  });

  it("can be a single month", () => {
    expect(depreciationSchedule(terms({ lifeMonths: 1 })).map((line) => line.charge)).toEqual([12_000]);
  });
});

describe("a reducing-balance schedule", () => {
  const reducing = terms({ cost: 100_000, residualValue: 10_000, lifeMonths: 60, method: "ReducingBalance" });

  it("charges twice the straight-line rate on what is left", () => {
    const lines = depreciationSchedule(reducing);
    expect(lines.slice(0, 3).map((line) => line.charge)).toEqual([3_333.33, 3_222.22, 3_114.81]);
    expect(lines.slice(0, 2).map((line) => line.bookValue)).toEqual([96_666.67, 93_444.45]);
  });

  it("prorates the first month by days", () => {
    const lines = depreciationSchedule({ ...reducing, purchaseDate: "2026-04-16" });
    expect(lines.slice(0, 2).map((line) => line.charge)).toEqual([1_666.67, 3_277.78]);
  });

  it("stops early when it reaches the residual value", () => {
    const lines = depreciationSchedule(terms({ cost: 1_000, residualValue: 900, lifeMonths: 60, method: "ReducingBalance" }));
    expect(lines.map((line) => line.charge)).toEqual([33.33, 32.22, 31.15, 3.3]);
    expect(lines.at(-1)?.bookValue).toBe(900);
  });

  it("changes to equal charges once those are higher, so it ends on the residual value", () => {
    const lines = depreciationSchedule(terms({ cost: 60_000, lifeMonths: 24, method: "ReducingBalance" }));
    const charges = lines.map((line) => line.charge);
    expect(charges[0]).toBe(5_000);
    expect(charges[11]).toBeCloseTo(charges[0]! * (11 / 12) ** 11, 1);
    const level = charges.slice(12);
    expect(Math.max(...level) - Math.min(...level)).toBeLessThan(0.03);
    expect(lines.at(-1)?.bookValue).toBe(0);
  });
});

describe("every schedule", () => {
  const cases = DepreciationMethods.flatMap((method) =>
    ["2026-01-01", "2026-01-31", "2026-02-28", "2028-02-29", "2026-06-17"].flatMap((purchaseDate) =>
      [1, 7, 12, 36, 120].map((lifeMonths) => terms({ method, purchaseDate, lifeMonths, cost: 9_999.99, residualValue: 123.45 })),
    ),
  );

  it.each(cases)("$method from $purchaseDate over $lifeMonths months reaches the residual value and never passes it", (item) => {
    const lines = depreciationSchedule(item);
    expect(sum(lines.map((line) => line.charge))).toBe(9_876.54);
    expect(lines.at(-1)?.bookValue).toBe(123.45);
    let month = item.purchaseDate.slice(0, 7);
    let value = item.cost;
    for (const line of lines) {
      expect([line.month, line.openingValue]).toEqual([month, value]);
      expect(line.charge).toBeGreaterThanOrEqual(0);
      expect(line.bookValue).toBeGreaterThanOrEqual(123.45);
      month = nextMonth(month);
      value = line.bookValue;
    }
  });
});

describe("accumulated depreciation", () => {
  it("is nothing before the purchase and everything after the life", () => {
    expect(accumulatedThrough(terms(), "2025-12")).toBe(0);
    expect(accumulatedThrough(terms(), "2026-03")).toBe(3_000);
    expect(accumulatedThrough(terms(), "2031-01")).toBe(12_000);
    expect(scheduledLine(terms(), "2027-01")).toBeUndefined();
  });

  it.each([
    ["2026-01-01", 0],
    ["2026-01-02", 32.26],
    ["2026-02-01", 1_000],
    ["2026-02-15", 1_500],
    ["2026-12-31", 11_967.74],
    ["2027-01-01", 12_000],
    ["2030-06-01", 12_000],
  ])("before %s counts the days owned", (date, expected) => {
    expect(accumulatedBefore(terms(), date)).toBe(expected);
  });

  it("spreads the purchase month over the days owned in it", () => {
    const bought = terms({ purchaseDate: "2026-04-16" });
    expect(accumulatedBefore(bought, "2026-04-16")).toBe(0);
    expect(accumulatedBefore(bought, "2026-04-19")).toBe(100);
    expect(accumulatedBefore(bought, "2026-05-01")).toBe(500);
  });

  it("spreads the last part month over the days left in the life", () => {
    const bought = terms({ purchaseDate: "2026-04-16" });
    expect(accumulatedBefore(bought, "2027-04-01")).toBe(11_500);
    expect(accumulatedBefore(bought, "2027-04-07")).toBe(11_700);
    expect(accumulatedBefore(bought, "2027-04-16")).toBe(12_000);
    expect(accumulatedBefore(bought, "2027-04-30")).toBe(12_000);
  });
});
