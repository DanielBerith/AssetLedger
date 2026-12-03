import { addMonths, dayOf, daysBetween, maxDate, minDate, type DateOnly } from "../common/dates.js";
import { firstDay, lastDay, monthOf, nextMonth, type Month } from "../common/months.js";
import { clamp, round } from "../common/numbers.js";

export const DepreciationMethods = ["StraightLine", "ReducingBalance"] as const;
export type DepreciationMethod = (typeof DepreciationMethods)[number];

/** Reducing balance charges this many times the straight-line rate on what is left of the cost. */
export const ReducingBalanceFactor = 2;

export interface DepreciationTerms {
  cost: number;
  residualValue: number;
  purchaseDate: DateOnly;
  lifeMonths: number;
  method: DepreciationMethod;
}

export interface ScheduleLine {
  month: Month;
  openingValue: number;
  charge: number;
  accumulated: number;
  bookValue: number;
}

/** The part of the purchase month the asset was owned for, counting the purchase date itself. */
export function firstMonthShare(purchaseDate: DateOnly): number {
  const days = dayOf(lastDay(monthOf(purchaseDate)));
  return (days - dayOf(purchaseDate) + 1) / days;
}

/**
 * Every month of an asset's life. The purchase month is charged by days, so an asset bought after the 1st ends with a
 * part month. The last month takes what rounding leaves, so the book value ends exactly on the residual value.
 */
export function depreciationSchedule(terms: DepreciationTerms): ScheduleLine[] {
  const { cost, residualValue, lifeMonths } = terms;
  const firstShare = firstMonthShare(terms.purchaseDate);
  const months = firstShare === 1 ? lifeMonths : lifeMonths + 1;
  const lines: ScheduleLine[] = [];
  let month = monthOf(terms.purchaseDate);
  let openingValue = cost;
  let elapsed = 0;
  for (let index = 1; index <= months && openingValue > residualValue; index++) {
    const ends = index === months ? lifeMonths : firstShare + index - 1;
    const bookValue = ends === lifeMonths ? residualValue : Math.max(residualValue, valueAfter(terms, openingValue, elapsed, ends));
    lines.push({
      month,
      openingValue,
      charge: round(openingValue - bookValue),
      accumulated: round(cost - bookValue),
      bookValue,
    });
    openingValue = bookValue;
    elapsed = ends;
    month = nextMonth(month);
  }
  return lines;
}

function valueAfter(terms: DepreciationTerms, openingValue: number, elapsed: number, ends: number): number {
  const { cost, residualValue, lifeMonths } = terms;
  if (terms.method === "StraightLine") {
    return round(cost - ((cost - residualValue) * ends) / lifeMonths);
  }
  const reducing = (openingValue * ReducingBalanceFactor) / lifeMonths;
  const levelOverRest = (openingValue - residualValue) / (lifeMonths - elapsed);
  return round(openingValue - Math.max(reducing, levelOverRest) * (ends - elapsed));
}

export function scheduledLine(terms: DepreciationTerms, month: Month): ScheduleLine | undefined {
  return depreciationSchedule(terms).find((line) => line.month === month);
}

export function accumulatedThrough(terms: DepreciationTerms, month: Month): number {
  return depreciationSchedule(terms).findLast((line) => line.month <= month)?.accumulated ?? 0;
}

/** Depreciation from the purchase date up to <date>, with the month of <date> charged by the days before it. */
export function accumulatedBefore(terms: DepreciationTerms, date: DateOnly): number {
  const month = monthOf(date);
  const line = scheduledLine(terms, month);
  if (!line) {
    return accumulatedThrough(terms, month);
  }
  const from = maxDate(terms.purchaseDate, firstDay(month));
  const to = minDate(addMonths(terms.purchaseDate, terms.lifeMonths), firstDay(nextMonth(month)));
  const days = daysBetween(from, to);
  const owned = clamp(daysBetween(from, date), 0, days);
  return round(line.accumulated - line.charge + (line.charge * owned) / days);
}
