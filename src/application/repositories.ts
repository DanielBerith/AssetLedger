import type { Asset, AssetStatus } from "../domain/assets/asset.js";
import type { EntryState } from "../domain/assets/depreciation-entry.js";
import type { DisposalKind } from "../domain/assets/disposal.js";
import type { AssetCategory } from "../domain/categories/asset-category.js";
import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { Month } from "../domain/common/months.js";
import type { DepreciationMethod } from "../domain/depreciation/depreciation.js";
import type { DepreciationPeriod, PeriodStatus } from "../domain/periods/depreciation-period.js";
import type { AssetFacts } from "../domain/reports/asset-report.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { UnitOfWork } from "./common/ports.js";

export interface CategoryFilter extends PageRequest {
  search?: string | undefined;
  isActive?: boolean | undefined;
}

export interface CategoryRepository {
  get(id: number): AssetCategory | undefined;
  byIds(ids: readonly number[]): Map<number, AssetCategory>;
  codeTaken(code: string): boolean;
  list(filter: CategoryFilter): Paged<AssetCategory>;
  /** Assets not disposed of, per category. */
  assetCounts(ids: readonly number[]): Map<number, number>;
  add(category: AssetCategory): AssetCategory;
}

export interface AssetFilter extends PageRequest {
  search?: string | undefined;
  categoryId?: number | undefined;
  status?: AssetStatus | undefined;
  method?: DepreciationMethod | undefined;
  disposalKind?: DisposalKind | undefined;
  purchasedFrom?: DateOnly | undefined;
  purchasedTo?: DateOnly | undefined;
  disposedFrom?: DateOnly | undefined;
  disposedTo?: DateOnly | undefined;
}

export interface FactsFilter {
  search?: string | undefined;
  categoryId?: number | undefined;
}

export interface EntryRecord extends EntryState {
  id: number;
  assetId: number;
}

export interface AssetRepository {
  get(id: number): Asset | undefined;
  numberTaken(number: string): boolean;
  list(filter: AssetFilter): Paged<Asset>;
  /** Assets in use, registered by the end of the month and not yet charged for it. */
  unposted(month: Month): Asset[];
  countUnposted(months: readonly Month[]): Map<Month, number>;
  inUse(categoryId: number | undefined): Asset[];
  disposedBetween(from: DateOnly, to: DateOnly): Asset[];
  entries(assetId: number, page: PageRequest): Paged<EntryRecord>;
  /** Every asset registered by the end of <to>, with its charges before <from> and from <from> to <to>. */
  facts(from: Month, to: Month, filter: FactsFilter): AssetFacts[];
  add(asset: Asset): Asset;
  remove(asset: Asset): void;
}

export interface PeriodFilter extends PageRequest {
  status?: PeriodStatus | undefined;
  year?: number | undefined;
}

export interface PeriodTotals {
  assets: number;
  amount: number;
  catchUp: number;
  onDisposals: number;
}

export interface PeriodRepository {
  byMonth(month: Month): DepreciationPeriod | undefined;
  latest(): DepreciationPeriod | undefined;
  lastLocked(): Month | null;
  totals(months: readonly Month[]): Map<Month, PeriodTotals>;
  list(filter: PeriodFilter): Paged<DepreciationPeriod>;
  add(period: DepreciationPeriod): DepreciationPeriod;
}

export interface Repositories extends AuditRepositories {
  categories: CategoryRepository;
  assets: AssetRepository;
  periods: PeriodRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}
