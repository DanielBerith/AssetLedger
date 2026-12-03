import type { DisposalKind } from "../assets/disposal.js";
import { sumBy } from "../common/numbers.js";

export interface DisposedAsset {
  kind: DisposalKind;
  proceeds: number;
  bookValue: number;
  gainOrLoss: number;
}

export interface DisposalTotals {
  assets: number;
  proceeds: number;
  bookValue: number;
  gains: number;
  losses: number;
  net: number;
}

export interface DisposalSummary extends DisposalTotals {
  kinds: (DisposalTotals & { kind: DisposalKind })[];
}

export function summarizeDisposals(disposed: readonly DisposedAsset[]): DisposalSummary {
  const kinds = [...Map.groupBy(disposed, (d) => d.kind)].map(([kind, group]) => ({ kind, ...totalsOf(group) }));
  return { ...totalsOf(disposed), kinds: kinds.sort((a, b) => (a.kind < b.kind ? -1 : 1)) };
}

function totalsOf(disposed: readonly DisposedAsset[]): DisposalTotals {
  return {
    assets: disposed.length,
    proceeds: sumBy(disposed, (d) => d.proceeds),
    bookValue: sumBy(disposed, (d) => d.bookValue),
    gains: sumBy(disposed, (d) => Math.max(0, d.gainOrLoss)),
    losses: sumBy(disposed, (d) => Math.max(0, -d.gainOrLoss)),
    net: sumBy(disposed, (d) => d.gainOrLoss),
  };
}
