import { expect } from "vitest";
import { Asset, type AssetDetails } from "../../../src/domain/assets/asset.js";
import { AssetCategory } from "../../../src/domain/categories/asset-category.js";
import { BusinessRuleError } from "../../../src/domain/common/errors.js";
import type { Month } from "../../../src/domain/common/months.js";
import type { DepreciationMethod, DepreciationTerms } from "../../../src/domain/depreciation/depreciation.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const Now = new Date("2026-03-16T09:00:00Z");

export function terms(overrides: Partial<DepreciationTerms> = {}): DepreciationTerms {
  return { cost: 12_000, residualValue: 0, purchaseDate: "2026-01-01", lifeMonths: 12, method: "StraightLine", ...overrides };
}

export function category(method: DepreciationMethod = "StraightLine", lifeMonths = 12, id = 1): AssetCategory {
  const created = AssetCategory.create(`CAT-${id}`, "Computer equipment", method, lifeMonths, Now);
  created.assignId(id);
  return created;
}

export function details(overrides: Partial<AssetDetails> = {}): AssetDetails {
  return { description: "Laptop", cost: 12_000, purchaseDate: "2026-01-01", residualValue: 0, ...overrides };
}

export function asset(overrides: Partial<AssetDetails> = {}, firstOpenMonth: Month | null = null): Asset {
  const registered = Asset.register("FA-001", details(overrides), category(), firstOpenMonth, Now);
  registered.assignId(1);
  return registered;
}

/** Runs <act> and returns the code of the rule it broke. */
export function brokenRule(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessRuleError);
    return (error as BusinessRuleError).code;
  }
  throw new Error("No rule was broken.");
}
