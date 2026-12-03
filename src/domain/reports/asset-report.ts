import type { Month } from "../common/months.js";
import { round, sumBy } from "../common/numbers.js";

/** An asset with its depreciation before and within the reported months. */
export interface AssetFacts {
  assetId: number;
  number: string;
  description: string;
  categoryId: number;
  cost: number;
  registeredIn: Month;
  disposedIn: Month | null;
  chargedBefore: number;
  chargedWithin: number;
}

export interface RegisterLine {
  assetId: number;
  number: string;
  description: string;
  categoryId: number;
  cost: number;
  accumulated: number;
  bookValue: number;
}

export interface RegisterTotals {
  assets: number;
  cost: number;
  accumulated: number;
  bookValue: number;
}

export interface CategoryTotals extends RegisterTotals {
  categoryId: number;
}

/** What was owned at the end of the month. */
export function registerAt(month: Month, facts: readonly AssetFacts[]): RegisterLine[] {
  return facts
    .filter((f) => f.registeredIn <= month && (f.disposedIn === null || f.disposedIn > month))
    .map((f) => {
      const accumulated = round(f.chargedBefore + f.chargedWithin);
      const { assetId, number, description, categoryId, cost } = f;
      return { assetId, number, description, categoryId, cost, accumulated, bookValue: round(cost - accumulated) };
    });
}

export function registerTotals(lines: readonly RegisterLine[]): RegisterTotals {
  return {
    assets: lines.length,
    cost: sumBy(lines, (l) => l.cost),
    accumulated: sumBy(lines, (l) => l.accumulated),
    bookValue: sumBy(lines, (l) => l.bookValue),
  };
}

export function totalsByCategory(lines: readonly RegisterLine[]): CategoryTotals[] {
  return [...Map.groupBy(lines, (l) => l.categoryId)].map(([categoryId, group]) => ({ categoryId, ...registerTotals(group) }));
}

export interface Movement {
  opening: number;
  additions: number;
  disposals: number;
  closing: number;
}

export interface CategoryMovements {
  categoryId: number;
  cost: Movement;
  depreciation: Movement;
  openingBookValue: number;
  closingBookValue: number;
}

/** How cost and depreciation moved between the start of <from> and the end of <to>, per category. */
export function movements(from: Month, to: Month, facts: readonly AssetFacts[]): CategoryMovements[] {
  const held = facts.filter((f) => f.registeredIn <= to && (f.disposedIn === null || f.disposedIn >= from));
  return [...Map.groupBy(held, (f) => f.categoryId)].map(([categoryId, group]) => {
    const disposed = group.filter((f) => f.disposedIn !== null && f.disposedIn <= to);
    const cost = movement(
      sumBy(group, (f) => (f.registeredIn < from ? f.cost : 0)),
      sumBy(group, (f) => (f.registeredIn >= from ? f.cost : 0)),
      sumBy(disposed, (f) => f.cost),
    );
    const depreciation = movement(
      sumBy(group, (f) => f.chargedBefore),
      sumBy(group, (f) => f.chargedWithin),
      sumBy(disposed, (f) => f.chargedBefore + f.chargedWithin),
    );
    return {
      categoryId,
      cost,
      depreciation,
      openingBookValue: round(cost.opening - depreciation.opening),
      closingBookValue: round(cost.closing - depreciation.closing),
    };
  });
}

function movement(opening: number, additions: number, disposals: number): Movement {
  return { opening, additions, disposals, closing: round(opening + additions - disposals) };
}
