import { Entity } from "../common/entity.js";
import type { Month } from "../common/months.js";

export const EntryKinds = ["Monthly", "Disposal"] as const;
export type EntryKind = (typeof EntryKinds)[number];

export interface EntryState {
  month: Month;
  kind: EntryKind;
  amount: number;
  /** The part of the amount that belongs to earlier months the asset missed. */
  catchUp: number;
  openingValue: number;
  bookValue: number;
  postedBy: string;
  postedAt: Date;
}

export class DepreciationEntry extends Entity {
  readonly state: Readonly<EntryState>;

  constructor(id: number, state: EntryState) {
    super(id);
    this.state = state;
  }
}
