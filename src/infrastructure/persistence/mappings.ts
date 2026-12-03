import { Asset, type AssetStatus } from "../../domain/assets/asset.js";
import type { DisposalKind } from "../../domain/assets/disposal.js";
import { AssetCategory } from "../../domain/categories/asset-category.js";
import type { DepreciationMethod } from "../../domain/depreciation/depreciation.js";
import { DepreciationPeriod, type PeriodStatus } from "../../domain/periods/depreciation-period.js";
import type { AggregateMapping, ChildMapping } from "./change-tracker.js";
import { toDate, toIso } from "./repository.js";
import { assetCategories, assets, depreciationEntries, depreciationPeriods } from "./schema.js";

export const categoryMapping: AggregateMapping<AssetCategory> = {
  entityType: "AssetCategory",
  table: assetCategories,
  row: (category) => {
    const { id: _id, version: _version, ...s } = category.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
};

export function restoreCategory(row: typeof assetCategories.$inferSelect): AssetCategory {
  return AssetCategory.restore({ ...row, method: row.method as DepreciationMethod, createdAt: new Date(row.createdAt) });
}

/** Earlier entries are never loaded or changed, so only the new ones are mapped. */
const entryMapping: ChildMapping<Asset> = {
  entityType: "DepreciationEntry",
  table: depreciationEntries,
  rows: (asset) =>
    asset.newEntries.map((entry) => ({
      entity: entry,
      row: { assetId: asset.id, ...entry.state, postedAt: entry.state.postedAt.toISOString() },
    })),
};

export const assetMapping: AggregateMapping<Asset> = {
  entityType: "Asset",
  table: assets,
  row: (asset) => {
    const { id: _id, version: _version, ...s } = asset.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
  children: [entryMapping],
};

export function restoreAsset(row: typeof assets.$inferSelect): Asset {
  return Asset.restore({
    ...row,
    method: row.method as DepreciationMethod,
    status: row.status as AssetStatus,
    disposalKind: row.disposalKind as DisposalKind | null,
    createdAt: new Date(row.createdAt),
  });
}

export const periodMapping: AggregateMapping<DepreciationPeriod> = {
  entityType: "DepreciationPeriod",
  table: depreciationPeriods,
  row: (period) => {
    const { id: _id, version: _version, ...s } = period.state;
    return { ...s, lastRunAt: s.lastRunAt.toISOString(), lockedAt: toIso(s.lockedAt) };
  },
};

export function restorePeriod(row: typeof depreciationPeriods.$inferSelect): DepreciationPeriod {
  return DepreciationPeriod.restore({
    ...row,
    status: row.status as PeriodStatus,
    lastRunAt: new Date(row.lastRunAt),
    lockedAt: toDate(row.lockedAt),
  });
}
