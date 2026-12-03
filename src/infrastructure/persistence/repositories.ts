import { and, asc, between, count, desc, eq, gte, inArray, isNull, lt, lte, max, ne, or, sql, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged, type PageRequest } from "../../application/common/paging.js";
import type {
  AssetFilter,
  AssetRepository,
  CategoryFilter,
  CategoryRepository,
  EntryRecord,
  FactsFilter,
  PeriodFilter,
  PeriodRepository,
  PeriodTotals,
  Repositories,
} from "../../application/repositories.js";
import type { Asset } from "../../domain/assets/asset.js";
import type { EntryKind } from "../../domain/assets/depreciation-entry.js";
import type { AssetCategory } from "../../domain/categories/asset-category.js";
import type { DateOnly } from "../../domain/common/dates.js";
import { monthOf, type Month } from "../../domain/common/months.js";
import { round } from "../../domain/common/numbers.js";
import type { DepreciationPeriod } from "../../domain/periods/depreciation-period.js";
import type { AssetFacts } from "../../domain/reports/asset-report.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import { assetMapping, categoryMapping, periodMapping, restoreAsset, restoreCategory, restorePeriod } from "./mappings.js";
import { allOf, contains, countRows, Repository } from "./repository.js";
import { assetCategories, assets, depreciationEntries, depreciationPeriods } from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

export class SqliteCategoryRepository extends Repository<AssetCategory> implements CategoryRepository {
  protected readonly mapping = categoryMapping;

  get(id: number): AssetCategory | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, AssetCategory> {
    const rows = this.db.select().from(assetCategories).where(inArray(assetCategories.id, [...new Set(ids)])).all();
    return new Map(rows.map((row) => [row.id, this.#restore(row)]));
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, assetCategories, eq(assetCategories.code, code)) > 0;
  }

  list(filter: CategoryFilter): Paged<AssetCategory> {
    const c = assetCategories;
    const condition = allOf([
      filter.search ? or(contains(c.code, filter.search), contains(c.name, filter.search)) : undefined,
      filter.isActive === undefined ? undefined : eq(c.isActive, filter.isActive),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(c).where(condition).orderBy(asc(c.code)).limit(size).offset(offset).all();
    return paged(rows.map((row) => this.#restore(row)), page, size, countRows(this.db, c, condition));
  }

  assetCounts(ids: readonly number[]): Map<number, number> {
    const rows = this.db
      .select({ categoryId: assets.categoryId, value: count() })
      .from(assets)
      .where(and(inArray(assets.categoryId, [...ids]), ne(assets.status, "Disposed")))
      .groupBy(assets.categoryId)
      .all();
    return new Map(rows.map((row) => [row.categoryId, row.value]));
  }

  #restore(row: typeof assetCategories.$inferSelect): AssetCategory {
    return this.loaded(row.id, () => restoreCategory(row));
  }
}

export class SqliteAssetRepository extends Repository<Asset> implements AssetRepository {
  protected readonly mapping = assetMapping;

  get(id: number): Asset | undefined {
    const row = this.db.select().from(assets).where(eq(assets.id, id)).get();
    return row ? this.#restore(row) : undefined;
  }

  numberTaken(number: string): boolean {
    return countRows(this.db, assets, eq(assets.number, number)) > 0;
  }

  list(filter: AssetFilter): Paged<Asset> {
    const a = assets;
    const condition = allOf([
      filter.search ? or(contains(a.number, filter.search), contains(a.description, filter.search)) : undefined,
      filter.categoryId === undefined ? undefined : eq(a.categoryId, filter.categoryId),
      filter.status === undefined ? undefined : eq(a.status, filter.status),
      filter.method === undefined ? undefined : eq(a.method, filter.method),
      filter.disposalKind === undefined ? undefined : eq(a.disposalKind, filter.disposalKind),
      filter.purchasedFrom === undefined ? undefined : gte(a.purchaseDate, filter.purchasedFrom),
      filter.purchasedTo === undefined ? undefined : lte(a.purchaseDate, filter.purchasedTo),
      filter.disposedFrom === undefined ? undefined : gte(a.disposedOn, filter.disposedFrom),
      filter.disposedTo === undefined ? undefined : lte(a.disposedOn, filter.disposedTo),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(a).where(condition).orderBy(asc(a.number)).limit(size).offset(offset).all();
    return paged(rows.map((row) => this.#restore(row)), page, size, countRows(this.db, a, condition));
  }

  unposted(month: Month): Asset[] {
    const rows = this.db.select().from(assets).where(unpostedFor(month)).orderBy(asc(assets.number)).all();
    return rows.map((row) => this.#restore(row));
  }

  countUnposted(months: readonly Month[]): Map<Month, number> {
    return new Map(months.map((month) => [month, countRows(this.db, assets, unpostedFor(month))]));
  }

  inUse(categoryId: number | undefined): Asset[] {
    const condition = allOf([eq(assets.status, "InUse"), categoryId === undefined ? undefined : eq(assets.categoryId, categoryId)]);
    const rows = this.db.select().from(assets).where(condition).orderBy(asc(assets.number)).all();
    return rows.map((row) => this.#restore(row));
  }

  disposedBetween(from: DateOnly, to: DateOnly): Asset[] {
    const rows = this.db.select().from(assets).where(between(assets.disposedOn, from, to)).orderBy(asc(assets.disposedOn)).all();
    return rows.map((row) => this.#restore(row));
  }

  entries(assetId: number, request: PageRequest): Paged<EntryRecord> {
    const e = depreciationEntries;
    const condition = eq(e.assetId, assetId);
    const { page, size, offset } = pageWindow(request);
    const rows = this.db.select().from(e).where(condition).orderBy(desc(e.month)).limit(size).offset(offset).all();
    const items = rows.map((row) => ({ ...row, kind: row.kind as EntryKind, postedAt: new Date(row.postedAt) }));
    return paged(items, page, size, countRows(this.db, e, condition));
  }

  facts(from: Month, to: Month, filter: FactsFilter): AssetFacts[] {
    const a = assets;
    const e = depreciationEntries;
    const rows = this.db
      .select({
        assetId: a.id,
        number: a.number,
        description: a.description,
        categoryId: a.categoryId,
        cost: a.cost,
        registeredIn: a.registeredIn,
        disposedOn: a.disposedOn,
        chargedBefore: sql<number>`coalesce(sum(case when ${e.month} < ${from} then ${e.amount} end), 0)`,
        chargedWithin: sql<number>`coalesce(sum(case when ${e.month} between ${from} and ${to} then ${e.amount} end), 0)`,
      })
      .from(a)
      .leftJoin(e, eq(e.assetId, a.id))
      .where(
        allOf([
          lte(a.registeredIn, to),
          filter.search ? or(contains(a.number, filter.search), contains(a.description, filter.search)) : undefined,
          filter.categoryId === undefined ? undefined : eq(a.categoryId, filter.categoryId),
        ]),
      )
      .groupBy(a.id)
      .orderBy(asc(a.number))
      .all();
    return rows.map(({ disposedOn, ...row }) => ({
      ...row,
      disposedIn: disposedOn === null ? null : monthOf(disposedOn),
      chargedBefore: round(row.chargedBefore),
      chargedWithin: round(row.chargedWithin),
    }));
  }

  #restore(row: typeof assets.$inferSelect): Asset {
    return this.loaded(row.id, () => restoreAsset(row));
  }
}

function unpostedFor(month: Month): SQL | undefined {
  return and(eq(assets.status, "InUse"), lte(assets.registeredIn, month), or(isNull(assets.postedThrough), lt(assets.postedThrough, month)));
}

export class SqlitePeriodRepository extends Repository<DepreciationPeriod> implements PeriodRepository {
  protected readonly mapping = periodMapping;

  byMonth(month: Month): DepreciationPeriod | undefined {
    const row = this.db.select().from(depreciationPeriods).where(eq(depreciationPeriods.month, month)).get();
    return row ? this.#restore(row) : undefined;
  }

  latest(): DepreciationPeriod | undefined {
    const row = this.db.select().from(depreciationPeriods).orderBy(desc(depreciationPeriods.month)).limit(1).get();
    return row ? this.#restore(row) : undefined;
  }

  lastLocked(): Month | null {
    const p = depreciationPeriods;
    return this.db.select({ month: max(p.month) }).from(p).where(eq(p.status, "Locked")).get()?.month ?? null;
  }

  totals(months: readonly Month[]): Map<Month, PeriodTotals> {
    const e = depreciationEntries;
    const rows = this.db
      .select({
        month: e.month,
        assets: count(),
        amount: sql<number>`sum(${e.amount})`,
        catchUp: sql<number>`sum(${e.catchUp})`,
        onDisposals: sql<number>`sum(case when ${e.kind} = 'Disposal' then ${e.amount} else 0 end)`,
      })
      .from(e)
      .where(inArray(e.month, [...months]))
      .groupBy(e.month)
      .all();
    return new Map(
      rows.map(({ month, ...t }) => [
        month,
        { assets: t.assets, amount: round(t.amount), catchUp: round(t.catchUp), onDisposals: round(t.onDisposals) },
      ]),
    );
  }

  list(filter: PeriodFilter): Paged<DepreciationPeriod> {
    const p = depreciationPeriods;
    const condition = allOf([
      filter.status === undefined ? undefined : eq(p.status, filter.status),
      filter.year === undefined ? undefined : sql`substr(${p.month}, 1, 4) = ${String(filter.year)}`,
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(p).where(condition).orderBy(desc(p.month)).limit(size).offset(offset).all();
    return paged(rows.map((row) => this.#restore(row)), page, size, countRows(this.db, p, condition));
  }

  #restore(row: typeof depreciationPeriods.$inferSelect): DepreciationPeriod {
    return this.loaded(row.id, () => restorePeriod(row));
  }
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    categories: new SqliteCategoryRepository(context),
    assets: new SqliteAssetRepository(context),
    periods: new SqlitePeriodRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}
