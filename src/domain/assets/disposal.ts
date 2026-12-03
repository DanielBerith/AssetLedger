import type { DateOnly } from "../common/dates.js";
import { BusinessRuleError } from "../common/errors.js";
import { round } from "../common/numbers.js";
import { accumulatedBefore, type DepreciationTerms } from "../depreciation/depreciation.js";

export const DisposalKinds = ["Sold", "Scrapped", "Lost"] as const;
export type DisposalKind = (typeof DisposalKinds)[number];

export const DisposalResults = ["Gain", "Loss", "BreakEven"] as const;
export type DisposalResult = (typeof DisposalResults)[number];

export interface DisposalFigures {
  disposedOn: DateOnly;
  proceeds: number;
  /** Depreciation still to charge for the days before the disposal. */
  finalCharge: number;
  accumulated: number;
  bookValue: number;
  gainOrLoss: number;
  result: DisposalResult;
}

export function resultOf(gainOrLoss: number): DisposalResult {
  if (gainOrLoss === 0) {
    return "BreakEven";
  }
  return gainOrLoss > 0 ? "Gain" : "Loss";
}

/** What disposing of an asset on a date would give, with <posted> already charged. */
export function disposalFigures(terms: DepreciationTerms, posted: number, disposedOn: DateOnly, proceeds: number): DisposalFigures {
  const accumulated = Math.max(posted, accumulatedBefore(terms, disposedOn));
  const bookValue = round(terms.cost - accumulated);
  const gainOrLoss = round(proceeds - bookValue);
  return {
    disposedOn,
    proceeds,
    finalCharge: round(accumulated - posted),
    accumulated,
    bookValue,
    gainOrLoss,
    result: resultOf(gainOrLoss),
  };
}

export function ensureProceedsFit(kind: DisposalKind, proceeds: number): void {
  if (kind === "Sold" && proceeds === 0) {
    throw new BusinessRuleError("proceeds_required", "A sale needs proceeds above 0; use Scrapped when nothing was received.");
  }
  if (kind === "Lost" && proceeds > 0) {
    throw new BusinessRuleError("proceeds_not_allowed", "A lost asset has no proceeds.");
  }
}
