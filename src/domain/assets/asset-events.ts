import type { DateOnly } from "../common/dates.js";
import type { DomainEvent } from "../common/entity.js";
import type { Month } from "../common/months.js";
import type { DisposalKind } from "./disposal.js";

export interface AssetFullyDepreciated extends DomainEvent {
  readonly type: "AssetFullyDepreciated";
  readonly assetId: number;
  readonly assetNumber: string;
  readonly month: Month;
  readonly residualValue: number;
}

export interface AssetDisposed extends DomainEvent {
  readonly type: "AssetDisposed";
  readonly assetId: number;
  readonly assetNumber: string;
  readonly disposedOn: DateOnly;
  readonly kind: DisposalKind;
  readonly proceeds: number;
  readonly bookValue: number;
  readonly gainOrLoss: number;
}
