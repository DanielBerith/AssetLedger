import { nextMonth, type Month } from "../common/months.js";
import { round, sum } from "../common/numbers.js";
import { depreciationSchedule, type DepreciationTerms } from "../depreciation/depreciation.js";

export interface ForecastAsset {
  categoryId: number;
  terms: DepreciationTerms;
  accumulated: number;
  registeredIn: Month;
}

export interface CategoryForecast {
  categoryId: number;
  amounts: number[];
  total: number;
}

export interface Forecast {
  months: Month[];
  amounts: number[];
  total: number;
  categories: CategoryForecast[];
}

/** The charges the next runs would post if nothing is bought or disposed of. Missed months fall in the first one. */
export function forecast(assets: readonly ForecastAsset[], from: Month, count: number): Forecast {
  const months = [from];
  while (months.length < count) {
    months.push(nextMonth(months[months.length - 1] as Month));
  }
  const categories = [...Map.groupBy(assets, (a) => a.categoryId)].map(([categoryId, group]) => {
    const charges = group.map((asset) => chargesOf(asset, months));
    const amounts = months.map((_, index) => sum(charges.map((c) => c[index] ?? 0)));
    return { categoryId, amounts, total: sum(amounts) };
  });
  const amounts = months.map((_, index) => sum(categories.map((c) => c.amounts[index] ?? 0)));
  return { months, amounts, total: sum(amounts), categories };
}

function chargesOf(asset: ForecastAsset, months: readonly Month[]): number[] {
  const schedule = depreciationSchedule(asset.terms);
  let charged = asset.accumulated;
  return months.map((month) => {
    if (month < asset.registeredIn) {
      return 0;
    }
    const accumulated = schedule.findLast((line) => line.month <= month)?.accumulated ?? 0;
    const amount = round(Math.max(0, accumulated - charged));
    charged = round(charged + amount);
    return amount;
  });
}
