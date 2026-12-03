import { z } from "zod";
import type { Month } from "../../domain/common/months.js";
import { shiftMonth } from "../../domain/common/months.js";
import { sumBy } from "../../domain/common/numbers.js";
import { DepreciationPeriod, ensureMonthIsNext, PeriodStatuses, type PeriodState } from "../../domain/periods/depreciation-period.js";
import { mapPage, type Paged } from "../common/paging.js";
import type { Transaction } from "../common/ports.js";
import { pagingShape, parse, parseMonth, query } from "../common/validation.js";
import { found, type AppUnitOfWork, type PeriodTotals, type Repositories } from "../repositories.js";

const periodQuery = z.object({ status: query.oneOf(PeriodStatuses), year: query.integer(2000, 2100), ...pagingShape });

export interface PeriodDto extends Omit<PeriodState, "version">, PeriodTotals {
  /** Assets registered in the month, or before it, that no run has charged for it yet. */
  unposted: number;
}

export interface ChargeLine {
  assetId: number;
  number: string;
  description: string;
  amount: number;
  catchUp: number;
  bookValue: number;
}

export interface RunDto {
  month: Month;
  assets: number;
  amount: number;
  lines: ChargeLine[];
}

const noTotals: PeriodTotals = { assets: 0, amount: 0, catchUp: 0, onDisposals: 0 };

export class PeriodService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<PeriodDto> {
    const filter = parse(periodQuery, input);
    return this.#uow.read((tx) => {
      const page = tx.periods.list(filter);
      const months = page.items.map((p) => p.month);
      const totals = tx.periods.totals(months);
      const unposted = tx.assets.countUnposted(months);
      return mapPage(page, (p) => periodDto(p, totals.get(p.month), unposted.get(p.month)));
    });
  }

  get(value: string): PeriodDto {
    const month = parseMonth(value);
    return this.#uow.read((tx) => describe(tx, found(tx.periods.byMonth(month), "Period", month)));
  }

  /** What a run would post now, without posting it. */
  preview(value: string): RunDto {
    const month = parseMonth(value);
    return this.#uow.read((tx) => {
      this.#ensureCanRun(tx, month);
      return runDto(
        month,
        tx.assets.unposted(month).flatMap((asset) => {
          const charge = asset.chargeFor(month);
          return charge ? [{ asset, charge }] : [];
        }),
      );
    });
  }

  /** Charges each asset for the month once; running it again only adds assets registered since. */
  run(actor: string, value: string): Promise<RunDto> {
    const month = parseMonth(value);
    return this.#uow.write(actor, (tx) => {
      const period = this.#ensureCanRun(tx, month) ?? tx.periods.add(DepreciationPeriod.open(month, tx.actor, tx.now));
      const result = runDto(
        month,
        tx.assets.unposted(month).flatMap((asset) => {
          const charge = asset.post(month, tx.actor, tx.now);
          return charge ? [{ asset, charge }] : [];
        }),
      );
      period.recordRun(result.assets, result.amount, tx.actor, tx.now);
      return result;
    });
  }

  lock(actor: string, value: string): Promise<PeriodDto> {
    const month = parseMonth(value);
    return this.#uow.write(actor, (tx) => {
      const period = found(tx.periods.byMonth(month), "Period", month);
      const unposted = tx.assets.countUnposted([month]).get(month) ?? 0;
      period.lock(tx.periods.byMonth(shiftMonth(month, -1)), unposted, tx.actor, tx.now);
      return describe(tx, period);
    });
  }

  #ensureCanRun(tx: Transaction<Repositories>, month: Month): DepreciationPeriod | undefined {
    const period = tx.periods.byMonth(month);
    if (period) {
      period.ensureOpen();
    } else {
      ensureMonthIsNext(month, tx.periods.latest()?.month ?? null, tx.now);
    }
    return period;
  }
}

type Charged = { asset: { id: number; state: { number: string; description: string } }; charge: { amount: number; catchUp: number; bookValue: number } };

function runDto(month: Month, charged: readonly Charged[]): RunDto {
  const lines = charged.map(({ asset, charge }) => ({
    assetId: asset.id,
    number: asset.state.number,
    description: asset.state.description,
    amount: charge.amount,
    catchUp: charge.catchUp,
    bookValue: charge.bookValue,
  }));
  return { month, assets: lines.length, amount: sumBy(lines, (l) => l.amount), lines };
}

function describe(tx: Transaction<Repositories>, period: DepreciationPeriod): PeriodDto {
  const { month } = period;
  return periodDto(period, tx.periods.totals([month]).get(month), tx.assets.countUnposted([month]).get(month));
}

function periodDto(period: DepreciationPeriod, totals: PeriodTotals = noTotals, unposted = 0): PeriodDto {
  const { id: _id, version: _version, ...state } = period.state;
  return { id: period.id, ...state, ...totals, unposted };
}
