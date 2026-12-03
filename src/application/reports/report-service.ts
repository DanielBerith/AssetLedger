import { z } from "zod";
import { dateOf, type DateOnly } from "../../domain/common/dates.js";
import { monthOf, nextMonth, type Month } from "../../domain/common/months.js";
import {
  movements,
  registerAt,
  registerTotals,
  totalsByCategory,
  type CategoryMovements,
  type CategoryTotals,
  type RegisterLine,
  type RegisterTotals,
} from "../../domain/reports/asset-report.js";
import { summarizeDisposals, type DisposalSummary } from "../../domain/reports/disposal-summary.js";
import { forecast, type CategoryForecast, type Forecast } from "../../domain/reports/forecast.js";
import { pageOf, type Paged } from "../common/paging.js";
import type { Transaction } from "../common/ports.js";
import { checkDateRange, checkMonthRange, pagingShape, parse, query } from "../common/validation.js";
import type { AppUnitOfWork, Repositories } from "../repositories.js";

const registerQuery = z.object({ month: query.month(), search: query.text(), categoryId: query.id(), ...pagingShape });

const movementQuery = z
  .object({ from: query.requiredMonth(), to: query.requiredMonth(), categoryId: query.id() })
  .superRefine((value, ctx) => checkMonthRange(value.from, value.to, ctx));

const forecastQuery = z.object({ months: query.integer(1, 60), categoryId: query.id() });

const disposalQuery = z
  .object({ from: query.requiredDate(), to: query.requiredDate() })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

type WithCategory<T> = T & { categoryCode: string; categoryName: string };

export interface RegisterDto extends Paged<WithCategory<RegisterLine>> {
  month: Month;
  totals: RegisterTotals;
  categories: WithCategory<CategoryTotals>[];
}

export interface MovementDto {
  from: Month;
  to: Month;
  categories: WithCategory<CategoryMovements>[];
}

export interface ForecastDto extends Forecast {
  categories: WithCategory<CategoryForecast>[];
}

export interface DisposalSummaryDto extends DisposalSummary {
  from: DateOnly;
  to: DateOnly;
}

export class ReportService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  /** The asset register at the end of a month, by default the current one. */
  register(input: unknown): RegisterDto {
    const filter = parse(registerQuery, input);
    return this.#uow.read((tx) => {
      const month = filter.month ?? monthOf(dateOf(tx.now));
      const lines = registerAt(month, tx.assets.facts(month, month, filter));
      const page = pageOf(lines, filter);
      return {
        month,
        totals: registerTotals(lines),
        categories: byCode(withCategories(tx, totalsByCategory(lines))),
        ...page,
        items: withCategories(tx, page.items),
      };
    });
  }

  movements(input: unknown): MovementDto {
    const { from, to, categoryId } = parse(movementQuery, input);
    return this.#uow.read((tx) => {
      const rows = movements(from, to, tx.assets.facts(from, to, { categoryId }));
      return { from, to, categories: byCode(withCategories(tx, rows)) };
    });
  }

  /** Starts at the next month to post, or at the current month when nothing has been posted. */
  forecast(input: unknown): ForecastDto {
    const { months = 12, categoryId } = parse(forecastQuery, input);
    return this.#uow.read((tx) => {
      const latest = tx.periods.latest()?.month;
      const assets = tx.assets.inUse(categoryId).map((asset) => {
        const { categoryId, accumulated, registeredIn } = asset.state;
        return { categoryId, terms: asset.terms, accumulated, registeredIn };
      });
      const result = forecast(assets, latest ? nextMonth(latest) : monthOf(dateOf(tx.now)), months);
      return { ...result, categories: byCode(withCategories(tx, result.categories)) };
    });
  }

  disposals(input: unknown): DisposalSummaryDto {
    const { from, to } = parse(disposalQuery, input);
    return this.#uow.read((tx) => {
      const disposed = tx.assets.disposedBetween(from, to).flatMap(({ bookValue, state }) => {
        const { disposalKind: kind, proceeds, gainOrLoss } = state;
        return kind === null || proceeds === null || gainOrLoss === null ? [] : [{ kind, proceeds, bookValue, gainOrLoss }];
      });
      return { from, to, ...summarizeDisposals(disposed) };
    });
  }
}

function withCategories<T extends { categoryId: number }>(tx: Transaction<Repositories>, rows: readonly T[]): WithCategory<T>[] {
  const categories = tx.categories.byIds(rows.map((r) => r.categoryId));
  return rows.map((row) => {
    const state = categories.get(row.categoryId)?.state;
    return { ...row, categoryCode: state?.code ?? "", categoryName: state?.name ?? "" };
  });
}

function byCode<T extends { categoryCode: string }>(rows: T[]): T[] {
  return rows.sort((a, b) => (a.categoryCode < b.categoryCode ? -1 : 1));
}
