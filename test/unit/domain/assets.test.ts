import { describe, expect, it } from "vitest";
import { Asset } from "../../../src/domain/assets/asset.js";
import type { AssetDisposed, AssetFullyDepreciated } from "../../../src/domain/assets/asset-events.js";
import { disposalFigures, ensureProceedsFit, resultOf } from "../../../src/domain/assets/disposal.js";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { asset, brokenRule, category, details, Now, terms } from "../support/test-data.js";

const later = new Date("2026-06-30T09:00:00Z");

function posted(...months: string[]): Asset {
  const registered = asset();
  for (const month of months) {
    registered.post(month, "user1", Now);
  }
  return registered;
}

describe("registering an asset", () => {
  it("takes the method and useful life of its category", () => {
    const registered = Asset.register(" fa-001 ", details(), category("ReducingBalance", 48), null, Now);
    expect(registered.state).toMatchObject({ number: "FA-001", method: "ReducingBalance", lifeMonths: 48, registeredIn: "2026-01", status: "InUse" });
  });

  it("can override both", () => {
    const registered = Asset.register("FA-001", details({ method: "StraightLine", lifeMonths: 24 }), category("ReducingBalance", 48), null, Now);
    expect([registered.state.method, registered.state.lifeMonths]).toEqual(["StraightLine", 24]);
  });

  it.each([
    [null, "2026-01"],
    ["2025-11", "2026-01"],
    ["2026-01", "2026-01"],
    ["2026-03", "2026-03"],
  ])("with %s as the first open month enters the register in %s", (firstOpen, expected) => {
    expect(asset({}, firstOpen).state.registeredIn).toBe(expected);
  });

  it.each([
    [{ purchaseDate: "2026-03-17" }, "purchase_in_future"],
    [{ residualValue: 12_000 }, "residual_not_below_cost"],
    [{ residualValue: 15_000 }, "residual_not_below_cost"],
    [{ description: "  " }, "required"],
  ])("is refused with %j", (overrides, code) => {
    expect(brokenRule(() => asset(overrides))).toBe(code);
  });

  it("is allowed on the purchase date", () => {
    expect(asset({ purchaseDate: "2026-03-16" }).status).toBe("InUse");
  });

  it("is refused in an inactive category", () => {
    const inactive = category();
    inactive.setActive(false);
    expect(brokenRule(() => Asset.register("FA-001", details(), inactive, null, Now))).toBe("category_inactive");
  });
});

describe("changing an asset", () => {
  it("is free until depreciation is posted", () => {
    const changed = asset();
    changed.update(details({ cost: 24_000, purchaseDate: "2026-02-10", description: "Workstation" }), category("ReducingBalance", 36, 2), "2026-03", Now);
    expect(changed.state).toMatchObject({ cost: 24_000, categoryId: 2, method: "ReducingBalance", lifeMonths: 36, registeredIn: "2026-03", description: "Workstation" });
  });

  it("is limited to the description after that", () => {
    const changed = posted("2026-01");
    changed.update(details({ description: "Laptop, Employee 001" }), category(), null, Now);
    expect(changed.state.description).toBe("Laptop, Employee 001");
  });

  it.each([{ cost: 12_500 }, { purchaseDate: "2026-01-02" }, { residualValue: 1 }, { lifeMonths: 24 }, { method: "ReducingBalance" as const }])(
    "after that refuses %j",
    (overrides) => {
      const changed = posted("2026-01");
      expect(brokenRule(() => changed.update(details(overrides), category(), null, Now))).toBe("asset_already_depreciated");
    },
  );

  it("after that refuses another category", () => {
    const changed = posted("2026-01");
    expect(brokenRule(() => changed.update(details(), category("StraightLine", 12, 2), null, Now))).toBe("asset_already_depreciated");
  });

  it("is refused once disposed of", () => {
    const sold = posted("2026-01", "2026-02");
    sold.dispose({ disposedOn: "2026-03-10", kind: "Sold", proceeds: 5_000, reason: "Sold" }, null, "user1", Now);
    expect(brokenRule(() => sold.update(details(), category(), null, Now))).toBe("asset_disposed");
  });

  it("by removing it is allowed only without depreciation", () => {
    expect(() => asset().ensureRemovable()).not.toThrow();
    expect(brokenRule(() => posted("2026-01").ensureRemovable())).toBe("asset_already_depreciated");
  });
});

describe("posting depreciation", () => {
  it("charges the month and moves the book value", () => {
    const charged = asset();
    expect(charged.post("2026-01", "user1", Now)).toEqual({ amount: 1_000, catchUp: 0, accumulated: 1_000, bookValue: 11_000 });
    expect([charged.bookValue, charged.state.postedThrough]).toEqual([11_000, "2026-01"]);
    expect(charged.newEntries.map((entry) => entry.state)).toEqual([
      { month: "2026-01", kind: "Monthly", amount: 1_000, catchUp: 0, openingValue: 12_000, bookValue: 11_000, postedBy: "user1", postedAt: Now },
    ]);
  });

  it("never charges a month twice, nor one before it", () => {
    const charged = posted("2026-02");
    expect(charged.post("2026-02", "user1", Now)).toBeNull();
    expect(charged.post("2026-01", "user1", Now)).toBeNull();
    expect(charged.newEntries).toHaveLength(1);
  });

  it("catches up the months an asset missed", () => {
    const charged = asset({}, "2026-03");
    expect(charged.post("2026-02", "user1", Now)).toBeNull();
    expect(charged.post("2026-03", "user1", Now)).toEqual({ amount: 3_000, catchUp: 2_000, accumulated: 3_000, bookValue: 9_000 });
  });

  it("marks the asset fully depreciated at the residual value", () => {
    const charged = asset({ purchaseDate: "2025-02-01", residualValue: 1_200 });
    const charge = charged.post("2026-02", "user1", Now);
    expect(charge).toEqual({ amount: 10_800, catchUp: 10_800, accumulated: 10_800, bookValue: 1_200 });
    expect([charged.status, charged.allowedTransitions]).toEqual(["FullyDepreciated", ["Disposed"]]);
    expect(charged.dequeueEvents() as AssetFullyDepreciated[]).toEqual([
      { type: "AssetFullyDepreciated", occurredAt: Now, assetId: 1, assetNumber: "FA-001", month: "2026-02", residualValue: 1_200 },
    ]);
    expect(charged.post("2026-03", "user1", Now)).toBeNull();
  });

  it("previews a charge without posting it", () => {
    const previewed = asset();
    expect(previewed.chargeFor("2026-02")).toEqual({ amount: 2_000, catchUp: 1_000, accumulated: 2_000, bookValue: 10_000 });
    expect(previewed.hasDepreciation).toBe(false);
  });
});

describe("disposal figures", () => {
  it("charge the days before the disposal and compare the proceeds with the book value", () => {
    expect(disposalFigures(terms(), 2_000, "2026-03-17", 10_000)).toEqual({
      disposedOn: "2026-03-17",
      proceeds: 10_000,
      finalCharge: 516.13,
      accumulated: 2_516.13,
      bookValue: 9_483.87,
      gainOrLoss: 516.13,
      result: "Gain",
    });
  });

  it("show a loss when the proceeds are below the book value", () => {
    expect(disposalFigures(terms(), 2_000, "2026-03-01", 0)).toMatchObject({ finalCharge: 0, bookValue: 10_000, gainOrLoss: -10_000, result: "Loss" });
  });

  it("never take back depreciation already posted", () => {
    expect(disposalFigures(terms(), 12_000, "2026-03-17", 500)).toMatchObject({ finalCharge: 0, bookValue: 0, gainOrLoss: 500 });
  });

  it.each([
    [0.01, "Gain"],
    [0, "BreakEven"],
    [-0.01, "Loss"],
  ])("call a result of %d a %s", (amount, result) => {
    expect(resultOf(amount)).toBe(result);
  });

  it("need proceeds for a sale and none for a lost asset", () => {
    expect(brokenRule(() => ensureProceedsFit("Sold", 0))).toBe("proceeds_required");
    expect(brokenRule(() => ensureProceedsFit("Lost", 1))).toBe("proceeds_not_allowed");
    expect(() => ensureProceedsFit("Scrapped", 0)).not.toThrow();
    expect(() => ensureProceedsFit("Scrapped", 50)).not.toThrow();
  });
});

describe("disposing of an asset", () => {
  const sale = { disposedOn: "2026-03-10", kind: "Sold" as const, proceeds: 10_000, reason: "Replaced" };

  it("posts the last days and records the gain", () => {
    const sold = posted("2026-01", "2026-02");
    sold.dispose(sale, null, "user2", Now);
    expect(sold.state).toMatchObject({
      status: "Disposed",
      accumulated: 2_290.32,
      postedThrough: "2026-03",
      disposedOn: "2026-03-10",
      proceeds: 10_000,
      gainOrLoss: 290.32,
      disposedBy: "user2",
    });
    expect(sold.newEntries.at(-1)?.state).toMatchObject({ month: "2026-03", kind: "Disposal", amount: 290.32, catchUp: 0, bookValue: 9_709.68 });
    expect(sold.dequeueEvents() as AssetDisposed[]).toMatchObject([{ type: "AssetDisposed", kind: "Sold", bookValue: 9_709.68, gainOrLoss: 290.32 }]);
  });

  it("works in the month it was bought, without earlier postings", () => {
    const returned = asset({ purchaseDate: "2026-03-02" });
    returned.dispose({ ...sale, proceeds: 12_000 }, null, "user1", Now);
    expect(returned.state).toMatchObject({ accumulated: 258.06, gainOrLoss: 258.06 });
  });

  it("charges missed months in the final entry when the asset was registered late", () => {
    const late = asset({}, "2026-03");
    late.dispose(sale, "2026-02", "user1", Now);
    expect(late.newEntries.map((entry) => [entry.state.amount, entry.state.catchUp])).toEqual([[2_290.32, 2_000]]);
  });

  it("posts nothing more on a fully depreciated asset", () => {
    const old = asset({ purchaseDate: "2025-01-01", residualValue: 2_000 });
    old.post("2026-02", "user1", Now);
    old.dispose({ ...sale, kind: "Scrapped", proceeds: 0 }, null, "user1", Now);
    expect(old.newEntries).toHaveLength(1);
    expect(old.state).toMatchObject({ accumulated: 10_000, gainOrLoss: -2_000 });
  });

  it("cannot happen twice", () => {
    const sold = posted("2026-01", "2026-02");
    sold.dispose(sale, null, "user1", Now);
    expect(() => sold.dispose(sale, null, "user1", Now)).toThrow(InvalidStatusTransitionError);
    expect(brokenRule(() => sold.disposalOn("2026-03-10", 0, null, Now))).toBe("asset_disposed");
  });

  it.each([
    ["2026-03-17", null, "invalid_disposal_date"],
    ["2025-12-31", null, "invalid_disposal_date"],
    ["2026-02-20", null, "month_already_posted"],
    ["2026-02-20", "2026-02", "period_locked"],
  ])("on %s with %s locked is refused", (disposedOn, locked, code) => {
    expect(brokenRule(() => posted("2026-01", "2026-02").disposalOn(disposedOn, 0, locked, Now))).toBe(code);
  });

  it("waits for the months before it to be posted", () => {
    const behind = posted("2026-01", "2026-02");
    expect(brokenRule(() => behind.disposalOn("2026-04-10", 0, null, later))).toBe("earlier_months_not_posted");
    behind.post("2026-03", "user1", later);
    expect(behind.disposalOn("2026-04-10", 0, null, later).finalCharge).toBe(300);
  });

  it("needs a reason and fitting proceeds", () => {
    const sold = posted("2026-01", "2026-02");
    expect(brokenRule(() => sold.dispose({ ...sale, reason: " " }, null, "user1", Now))).toBe("required");
    expect(brokenRule(() => sold.dispose({ ...sale, proceeds: 0 }, null, "user1", Now))).toBe("proceeds_required");
    expect(sold.status).toBe("InUse");
  });
});

describe("a category", () => {
  it("is activated and deactivated once", () => {
    const toggled = category();
    expect(brokenRule(() => toggled.setActive(true))).toBe("category_already_active");
    toggled.setActive(false);
    expect(brokenRule(() => toggled.setActive(false))).toBe("category_already_inactive");
  });

  it("has a useful life from 1 to 600 months", () => {
    expect(brokenRule(() => category("StraightLine", 0))).toBe("out_of_range");
    expect(brokenRule(() => category("StraightLine", 601))).toBe("out_of_range");
    expect(category("StraightLine", 600).state.lifeMonths).toBe(600);
  });
});
