import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { firstDay, isMonth, lastDay, nextMonth, shiftMonth } from "../../../src/domain/common/months.js";
import { DepreciationPeriod, ensureMonthIsNext, type DepreciationPosted } from "../../../src/domain/periods/depreciation-period.js";
import { brokenRule, Now } from "../support/test-data.js";

function period(month: string, locked = false): DepreciationPeriod {
  const opened = DepreciationPeriod.open(month, "user1", Now);
  opened.recordRun(2, 1_500, "user1", Now);
  if (locked) {
    opened.lock(undefined, 0, "user1", Now);
  }
  return opened;
}

describe("months", () => {
  it.each([
    ["2026-01", true],
    ["2026-12", true],
    ["2026-13", false],
    ["2026-00", false],
    ["2026-1", false],
    ["2026-01-01", false],
  ])("%s is read as a month: %s", (value, expected) => {
    expect(isMonth(value)).toBe(expected);
  });

  it("know their first and last day and their neighbours", () => {
    expect([firstDay("2028-02"), lastDay("2028-02"), lastDay("2026-02")]).toEqual(["2028-02-01", "2028-02-29", "2026-02-28"]);
    expect([nextMonth("2026-12"), shiftMonth("2026-01", -1), shiftMonth("2026-03", -15)]).toEqual(["2027-01", "2025-12", "2024-12"]);
  });
});

describe("the next month to post", () => {
  it("can be any ended month at first", () => {
    expect(() => ensureMonthIsNext("2026-02", null, Now)).not.toThrow();
    expect(() => ensureMonthIsNext("2024-07", null, Now)).not.toThrow();
  });

  it("follows the latest one after that", () => {
    expect(() => ensureMonthIsNext("2026-02", "2026-01", Now)).not.toThrow();
    expect(brokenRule(() => ensureMonthIsNext("2026-02", "2025-12", Now))).toBe("earlier_period_not_posted");
    expect(brokenRule(() => ensureMonthIsNext("2025-10", "2025-12", Now))).toBe("period_before_first");
  });

  it("must be over", () => {
    expect(brokenRule(() => ensureMonthIsNext("2026-03", "2026-02", Now))).toBe("period_not_ended");
    expect(brokenRule(() => ensureMonthIsNext("2026-03", "2026-02", new Date("2026-03-31T23:59:00Z")))).toBe("period_not_ended");
    expect(() => ensureMonthIsNext("2026-03", "2026-02", new Date("2026-04-01T00:00:00Z"))).not.toThrow();
  });
});

describe("a period", () => {
  it("counts its runs and reports what each one posted", () => {
    const run = period("2026-02");
    run.recordRun(1, 250, "user2", Now);
    expect(run.state).toMatchObject({ runs: 2, lastRunBy: "user2", status: "Posted" });
    expect(run.dequeueEvents() as DepreciationPosted[]).toEqual([
      { type: "DepreciationPosted", occurredAt: Now, month: "2026-02", run: 1, assets: 2, amount: 1_500 },
      { type: "DepreciationPosted", occurredAt: Now, month: "2026-02", run: 2, assets: 1, amount: 250 },
    ]);
  });

  it("reports nothing for a run without charges", () => {
    const run = DepreciationPeriod.open("2026-02", "user1", Now);
    run.recordRun(0, 0, "user1", Now);
    expect([run.state.runs, run.hasEvents]).toEqual([1, false]);
  });

  it("is locked after the month before it, once nothing is left to post", () => {
    const run = period("2026-02");
    expect(brokenRule(() => run.lock(period("2026-01"), 0, "user1", Now))).toBe("earlier_period_unlocked");
    expect(brokenRule(() => run.lock(period("2026-01", true), 1, "user1", Now))).toBe("assets_not_posted");
    run.lock(period("2026-01", true), 0, "user2", Now);
    expect(run.state).toMatchObject({ status: "Locked", lockedBy: "user2", lockedAt: Now });
  });

  it("takes no runs and no second lock once locked", () => {
    const locked = period("2026-02", true);
    expect(brokenRule(() => locked.recordRun(1, 10, "user1", Now))).toBe("period_locked");
    expect(() => locked.lock(undefined, 0, "user1", Now)).toThrow(InvalidStatusTransitionError);
  });
});
