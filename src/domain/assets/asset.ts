import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Formats } from "../common/formats.js";
import { Guard } from "../common/guard.js";
import { firstDay, monthOf, nextMonth, shiftMonth, type Month } from "../common/months.js";
import { round } from "../common/numbers.js";
import { StatusTransitions } from "../common/status-transitions.js";
import type { AssetCategory } from "../categories/asset-category.js";
import { accumulatedBefore, accumulatedThrough, scheduledLine, type DepreciationMethod, type DepreciationTerms } from "../depreciation/depreciation.js";
import type { AssetDisposed, AssetFullyDepreciated } from "./asset-events.js";
import { DepreciationEntry, type EntryKind } from "./depreciation-entry.js";
import { disposalFigures, ensureProceedsFit, type DisposalFigures, type DisposalKind } from "./disposal.js";

export const AssetStatuses = ["InUse", "FullyDepreciated", "Disposed"] as const;
export type AssetStatus = (typeof AssetStatuses)[number];

export interface AssetState {
  id: number;
  version: number;
  number: string;
  description: string;
  categoryId: number;
  cost: number;
  purchaseDate: DateOnly;
  residualValue: number;
  method: DepreciationMethod;
  lifeMonths: number;
  registeredIn: Month;
  status: AssetStatus;
  accumulated: number;
  postedThrough: Month | null;
  disposedOn: DateOnly | null;
  disposalKind: DisposalKind | null;
  proceeds: number | null;
  gainOrLoss: number | null;
  disposalReason: string | null;
  disposedBy: string | null;
  createdAt: Date;
}

/** The terms left out take the category's defaults. */
export interface AssetDetails {
  description: string;
  cost: number;
  purchaseDate: DateOnly;
  residualValue: number;
  method?: DepreciationMethod | null;
  lifeMonths?: number | null;
}

export interface DisposalDetails {
  disposedOn: DateOnly;
  kind: DisposalKind;
  proceeds: number;
  reason: string;
}

export interface MonthCharge {
  amount: number;
  catchUp: number;
  accumulated: number;
  bookValue: number;
}

export class Asset extends AggregateRoot {
  static readonly NumberMaxLength = 30;
  static readonly DescriptionMaxLength = 200;
  static readonly ReasonMaxLength = 300;
  static readonly MaxAmount = 1_000_000_000;
  static readonly Transitions = new StatusTransitions<AssetStatus>("Asset", AssetStatuses)
    .allow("InUse", "FullyDepreciated", "Disposed")
    .allow("FullyDepreciated", "Disposed");

  readonly state: Readonly<AssetState>;
  readonly #state: AssetState;
  readonly #newEntries: DepreciationEntry[] = [];

  private constructor(state: AssetState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  /** <firstOpenMonth> is the month after the last locked one; an asset found late enters the register there. */
  static register(number: string, details: AssetDetails, category: AssetCategory, firstOpenMonth: Month | null, now: Date): Asset {
    const asset = new Asset({
      id: 0,
      version: 0,
      number: Guard.code(number, "Number", Asset.NumberMaxLength),
      description: "",
      categoryId: 0,
      cost: 0,
      purchaseDate: details.purchaseDate,
      residualValue: 0,
      method: category.state.method,
      lifeMonths: category.state.lifeMonths,
      registeredIn: monthOf(details.purchaseDate),
      status: "InUse",
      accumulated: 0,
      postedThrough: null,
      disposedOn: null,
      disposalKind: null,
      proceeds: null,
      gainOrLoss: null,
      disposalReason: null,
      disposedBy: null,
      createdAt: now,
    });
    asset.#apply(details, category, firstOpenMonth, now);
    return asset;
  }

  static restore(state: AssetState): Asset {
    return new Asset(state);
  }

  get number(): string {
    return this.#state.number;
  }

  get status(): AssetStatus {
    return this.#state.status;
  }

  get bookValue(): number {
    return round(this.#state.cost - this.#state.accumulated);
  }

  get terms(): DepreciationTerms {
    const { cost, residualValue, purchaseDate, lifeMonths, method } = this.#state;
    return { cost, residualValue, purchaseDate, lifeMonths, method };
  }

  get allowedTransitions(): AssetStatus[] {
    return Asset.Transitions.allowedFrom(this.status);
  }

  /** Entries posted since loading; the earlier ones stay in the database. */
  get newEntries(): readonly DepreciationEntry[] {
    return this.#newEntries;
  }

  get hasDepreciation(): boolean {
    return this.#state.postedThrough !== null;
  }

  /** Cost, dates and method are fixed once depreciation has been posted on them. */
  update(details: AssetDetails, category: AssetCategory, firstOpenMonth: Month | null, now: Date): void {
    this.#ensureNotDisposed("be changed");
    if (!this.hasDepreciation) {
      this.#apply(details, category, firstOpenMonth, now);
      return;
    }
    const s = this.#state;
    const same =
      category.id === s.categoryId &&
      details.cost === s.cost &&
      details.purchaseDate === s.purchaseDate &&
      details.residualValue === s.residualValue &&
      (details.method ?? s.method) === s.method &&
      (details.lifeMonths ?? s.lifeMonths) === s.lifeMonths;
    if (!same) {
      throw new BusinessRuleError(
        "asset_already_depreciated",
        `Asset ${s.number} has depreciation posted through ${s.postedThrough}; only its description can change.`,
      );
    }
    s.description = Guard.text(details.description, "Description", Asset.DescriptionMaxLength);
  }

  ensureRemovable(): void {
    if (this.hasDepreciation || this.status === "Disposed") {
      throw new BusinessRuleError("asset_already_depreciated", `Asset ${this.number} has depreciation posted; dispose of it instead.`);
    }
  }

  /** What a run for the month would charge: the month itself and any earlier months the asset missed. */
  chargeFor(month: Month): MonthCharge | null {
    const s = this.#state;
    if (s.status !== "InUse" || month < s.registeredIn || (s.postedThrough !== null && month <= s.postedThrough)) {
      return null;
    }
    const accumulated = accumulatedThrough(this.terms, month);
    const amount = round(accumulated - s.accumulated);
    const ownCharge = scheduledLine(this.terms, month)?.charge ?? 0;
    return { amount, catchUp: round(Math.max(0, amount - ownCharge)), accumulated, bookValue: round(s.cost - accumulated) };
  }

  post(month: Month, actor: string, now: Date): MonthCharge | null {
    const charge = this.chargeFor(month);
    if (!charge) {
      return null;
    }
    this.#charge(month, "Monthly", charge, actor, now);
    if (charge.bookValue === this.#state.residualValue) {
      this.#changeStatus("FullyDepreciated");
      this.raise((): AssetFullyDepreciated => ({
        type: "AssetFullyDepreciated",
        occurredAt: now,
        assetId: this.id,
        assetNumber: this.number,
        month,
        residualValue: this.#state.residualValue,
      }));
    }
    return charge;
  }

  disposalOn(disposedOn: DateOnly, proceeds: number, lastLocked: Month | null, now: Date): DisposalFigures {
    this.#ensureNotDisposed("be disposed of again");
    this.#ensureDisposalDate(disposedOn, lastLocked, now);
    return disposalFigures(this.terms, this.#state.accumulated, disposedOn, proceeds);
  }

  dispose(details: DisposalDetails, lastLocked: Month | null, actor: string, now: Date): DisposalFigures {
    Asset.Transitions.ensureCanTransition(this.status, "Disposed");
    ensureProceedsFit(details.kind, details.proceeds);
    const reason = Guard.text(details.reason, "Reason", Asset.ReasonMaxLength);
    const figures = this.disposalOn(details.disposedOn, details.proceeds, lastLocked, now);
    if (this.status === "InUse") {
      const month = monthOf(details.disposedOn);
      const { finalCharge: amount, accumulated, bookValue } = figures;
      const missed = accumulatedBefore(this.terms, firstDay(month)) - this.#state.accumulated;
      this.#charge(month, "Disposal", { amount, catchUp: round(Math.max(0, missed)), accumulated, bookValue }, actor, now);
    }
    const s = this.#state;
    this.#changeStatus("Disposed");
    s.disposedOn = details.disposedOn;
    s.disposalKind = details.kind;
    s.proceeds = details.proceeds;
    s.gainOrLoss = figures.gainOrLoss;
    s.disposalReason = reason;
    s.disposedBy = actor;
    this.raise((): AssetDisposed => ({
      type: "AssetDisposed",
      occurredAt: now,
      assetId: this.id,
      assetNumber: this.number,
      disposedOn: details.disposedOn,
      kind: details.kind,
      proceeds: details.proceeds,
      bookValue: figures.bookValue,
      gainOrLoss: figures.gainOrLoss,
    }));
    return figures;
  }

  #apply(details: AssetDetails, category: AssetCategory, firstOpenMonth: Month | null, now: Date): void {
    category.ensureActive();
    const today = dateOf(now);
    if (details.purchaseDate > today) {
      throw new BusinessRuleError("purchase_in_future", `The purchase date cannot be after today, ${today}.`);
    }
    if (details.residualValue >= details.cost) {
      throw new BusinessRuleError(
        "residual_not_below_cost",
        `The residual value of ${Formats.amount(details.residualValue)} must be below the cost of ${Formats.amount(details.cost)}.`,
      );
    }
    const s = this.#state;
    const purchaseMonth = monthOf(details.purchaseDate);
    s.description = Guard.text(details.description, "Description", Asset.DescriptionMaxLength);
    s.categoryId = category.id;
    s.cost = details.cost;
    s.purchaseDate = details.purchaseDate;
    s.residualValue = details.residualValue;
    s.method = details.method ?? category.state.method;
    s.lifeMonths = details.lifeMonths ?? category.state.lifeMonths;
    s.registeredIn = firstOpenMonth !== null && firstOpenMonth > purchaseMonth ? firstOpenMonth : purchaseMonth;
  }

  #charge(month: Month, kind: EntryKind, charge: MonthCharge, actor: string, now: Date): void {
    const openingValue = this.bookValue;
    this.#newEntries.push(
      new DepreciationEntry(0, {
        month,
        kind,
        amount: charge.amount,
        catchUp: charge.catchUp,
        openingValue,
        bookValue: charge.bookValue,
        postedBy: actor,
        postedAt: now,
      }),
    );
    this.#state.accumulated = charge.accumulated;
    this.#state.postedThrough = month;
  }

  #ensureDisposalDate(disposedOn: DateOnly, lastLocked: Month | null, now: Date): void {
    const s = this.#state;
    const today = dateOf(now);
    const month = monthOf(disposedOn);
    if (disposedOn > today || disposedOn < s.purchaseDate) {
      throw new BusinessRuleError("invalid_disposal_date", `The disposal date must be from ${s.purchaseDate} to today, ${today}.`);
    }
    if (lastLocked !== null && month <= lastLocked) {
      throw new BusinessRuleError("period_locked", `${month} is locked; the first open day is ${firstDay(nextMonth(lastLocked))}.`);
    }
    if (s.status === "FullyDepreciated") {
      return;
    }
    if (s.postedThrough !== null && month <= s.postedThrough) {
      throw new BusinessRuleError(
        "month_already_posted",
        `Depreciation on asset ${s.number} is already posted through ${s.postedThrough}; use a date from ${firstDay(nextMonth(s.postedThrough))}.`,
      );
    }
    const before = shiftMonth(month, -1);
    if (before >= s.registeredIn && (s.postedThrough === null || s.postedThrough < before)) {
      throw new BusinessRuleError("earlier_months_not_posted", `Post depreciation through ${before} before disposing of asset ${s.number} in ${month}.`);
    }
  }

  #ensureNotDisposed(action: string): void {
    if (this.status === "Disposed") {
      throw new BusinessRuleError("asset_disposed", `Asset ${this.number} was disposed of on ${this.#state.disposedOn} and cannot ${action}.`);
    }
  }

  #changeStatus(to: AssetStatus): void {
    Asset.Transitions.ensureCanTransition(this.status, to);
    this.#state.status = to;
  }
}
