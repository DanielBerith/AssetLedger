import { dateOf } from "../common/dates.js";
import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Formats } from "../common/formats.js";
import { lastDay, nextMonth, type Month } from "../common/months.js";
import { StatusTransitions } from "../common/status-transitions.js";

export const PeriodStatuses = ["Posted", "Locked"] as const;
export type PeriodStatus = (typeof PeriodStatuses)[number];

export interface PeriodState {
  id: number;
  version: number;
  month: Month;
  status: PeriodStatus;
  runs: number;
  lastRunAt: Date;
  lastRunBy: string;
  lockedAt: Date | null;
  lockedBy: string | null;
}

export interface DepreciationPosted extends DomainEvent {
  readonly type: "DepreciationPosted";
  readonly month: Month;
  readonly run: number;
  readonly assets: number;
  readonly amount: number;
}

/** A month whose depreciation has been posted. */
export class DepreciationPeriod extends AggregateRoot {
  static readonly Transitions = new StatusTransitions<PeriodStatus>("Period", PeriodStatuses).allow("Posted", "Locked");

  readonly state: Readonly<PeriodState>;
  readonly #state: PeriodState;

  private constructor(state: PeriodState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static open(month: Month, actor: string, now: Date): DepreciationPeriod {
    return new DepreciationPeriod({
      id: 0,
      version: 0,
      month,
      status: "Posted",
      runs: 0,
      lastRunAt: now,
      lastRunBy: actor,
      lockedAt: null,
      lockedBy: null,
    });
  }

  static restore(state: PeriodState): DepreciationPeriod {
    return new DepreciationPeriod(state);
  }

  get month(): Month {
    return this.#state.month;
  }

  get isLocked(): boolean {
    return this.#state.status === "Locked";
  }

  ensureOpen(): void {
    if (this.isLocked) {
      throw new BusinessRuleError("period_locked", `${this.month} is locked.`);
    }
  }

  recordRun(assets: number, amount: number, actor: string, now: Date): void {
    this.ensureOpen();
    const s = this.#state;
    s.runs += 1;
    s.lastRunAt = now;
    s.lastRunBy = actor;
    if (assets > 0) {
      const run = s.runs;
      this.raise((): DepreciationPosted => ({ type: "DepreciationPosted", occurredAt: now, month: this.month, run, assets, amount }));
    }
  }

  /** Months are locked in order, once every asset in them has been charged. */
  lock(previous: DepreciationPeriod | undefined, unposted: number, actor: string, now: Date): void {
    DepreciationPeriod.Transitions.ensureCanTransition(this.#state.status, "Locked");
    if (previous && !previous.isLocked) {
      throw new BusinessRuleError("earlier_period_unlocked", `Lock ${previous.month} before ${this.month}.`);
    }
    if (unposted > 0) {
      const assets = Formats.count(unposted, "asset was", "assets were");
      throw new BusinessRuleError("assets_not_posted", `${assets} registered after the last run for ${this.month}; run it again first.`);
    }
    this.#state.status = "Locked";
    this.#state.lockedAt = now;
    this.#state.lockedBy = actor;
  }
}

/** A new month can be posted once it has ended, and only right after the latest posted month. */
export function ensureMonthIsNext(month: Month, latest: Month | null, now: Date): void {
  if (lastDay(month) >= dateOf(now)) {
    throw new BusinessRuleError("period_not_ended", `${month} can be posted after it ends on ${lastDay(month)}.`);
  }
  if (latest === null) {
    return;
  }
  const next = nextMonth(latest);
  if (month > next) {
    throw new BusinessRuleError("earlier_period_not_posted", `Post ${next} before ${month}.`);
  }
  if (month < next) {
    throw new BusinessRuleError("period_before_first", `${month} is before the first posted month; its depreciation was caught up there.`);
  }
}
