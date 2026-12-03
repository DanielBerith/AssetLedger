import { z } from "zod";
import { Asset, AssetStatuses, type AssetState, type AssetStatus } from "../../domain/assets/asset.js";
import { DisposalKinds, resultOf, type DisposalFigures, type DisposalResult } from "../../domain/assets/disposal.js";
import { AssetCategory } from "../../domain/categories/asset-category.js";
import { nextMonth, type Month } from "../../domain/common/months.js";
import { DepreciationMethods, depreciationSchedule, type ScheduleLine } from "../../domain/depreciation/depreciation.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import type { Transaction } from "../common/ports.js";
import {
  checkDateRange,
  code,
  date,
  id,
  integer,
  number,
  object,
  oneOf,
  pagingShape,
  parse,
  query,
  text,
} from "../common/validation.js";
import { found, type AppUnitOfWork, type EntryRecord, type Repositories } from "../repositories.js";

const assetShape = {
  description: text(Asset.DescriptionMaxLength),
  categoryId: id(),
  cost: number({ min: 0, max: Asset.MaxAmount, decimals: 2 }),
  purchaseDate: date(),
  residualValue: number({ min: 0, minInclusive: true, max: Asset.MaxAmount, decimals: 2 }).default(0),
  method: oneOf(DepreciationMethods).nullish(),
  lifeMonths: integer(1, AssetCategory.MaxLifeMonths).nullish(),
};

const registerAssetRequest = object({ number: code(Asset.NumberMaxLength), ...assetShape });

const updateAssetRequest = object(assetShape);

const proceedsRule = { min: 0, minInclusive: true, max: Asset.MaxAmount, decimals: 2 };

const disposeAssetRequest = object({
  disposedOn: date(),
  kind: oneOf(DisposalKinds),
  proceeds: number(proceedsRule).default(0),
  reason: text(Asset.ReasonMaxLength),
});

const disposalQuoteQuery = z.object({ disposedOn: query.requiredDate(), proceeds: query.number(proceedsRule) });

const assetQuery = z
  .object({
    search: query.text(),
    categoryId: query.id(),
    status: query.oneOf(AssetStatuses),
    method: query.oneOf(DepreciationMethods),
    disposalKind: query.oneOf(DisposalKinds),
    purchasedFrom: query.date(),
    purchasedTo: query.date(),
    disposedFrom: query.date(),
    disposedTo: query.date(),
    ...pagingShape,
  })
  .superRefine((value, ctx) => {
    checkDateRange(value.purchasedFrom, value.purchasedTo, ctx, "purchasedTo", "purchasedFrom");
    checkDateRange(value.disposedFrom, value.disposedTo, ctx, "disposedTo", "disposedFrom");
  });

const entryQuery = z.object({ ...pagingShape });

export interface AssetDto extends Omit<AssetState, "version"> {
  categoryCode: string;
  bookValue: number;
  disposalResult: DisposalResult | null;
  allowedTransitions: AssetStatus[];
}

export interface ScheduleDto {
  assetId: number;
  number: string;
  postedThrough: Month | null;
  /** Months of depreciation in the schedule not covered by a posting yet. */
  monthsLeft: number;
  lines: (ScheduleLine & { isPosted: boolean })[];
}

export interface DisposalQuoteDto extends DisposalFigures {
  assetId: number;
  number: string;
}

export class AssetService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<AssetDto> {
    const filter = parse(assetQuery, input);
    return this.#uow.read((tx) => {
      const page = tx.assets.list(filter);
      const categories = tx.categories.byIds(page.items.map((a) => a.state.categoryId));
      return mapPage(page, (a) => assetDto(a, categories.get(a.state.categoryId)));
    });
  }

  get(id: number): AssetDto {
    return this.#uow.read((tx) => describe(tx, found(tx.assets.get(id), "Asset", id)));
  }

  schedule(id: number): ScheduleDto {
    return this.#uow.read((tx) => {
      const asset = found(tx.assets.get(id), "Asset", id);
      const { number, postedThrough, status } = asset.state;
      const lines = depreciationSchedule(asset.terms).map((line) => ({ ...line, isPosted: postedThrough !== null && line.month <= postedThrough }));
      const monthsLeft = status === "Disposed" ? 0 : lines.filter((line) => !line.isPosted).length;
      return { assetId: asset.id, number, postedThrough, monthsLeft, lines };
    });
  }

  entries(id: number, input: unknown): Paged<EntryRecord> {
    const page = parse(entryQuery, input);
    return this.#uow.read((tx) => {
      found(tx.assets.get(id), "Asset", id);
      return tx.assets.entries(id, page);
    });
  }

  register(actor: string, input: unknown): Promise<AssetDto> {
    const request = parse(registerAssetRequest, input);
    return this.#uow.write(actor, (tx) => {
      const category = found(tx.categories.get(request.categoryId), "Category", request.categoryId);
      const asset = Asset.register(request.number, request, category, firstOpenMonth(tx), tx.now);
      if (tx.assets.numberTaken(asset.number)) {
        throw new ConflictError(`Asset number ${asset.number} is already in use.`);
      }
      tx.assets.add(asset);
      tx.save();
      return assetDto(asset, category);
    });
  }

  update(actor: string, id: number, input: unknown): Promise<AssetDto> {
    const request = parse(updateAssetRequest, input);
    return this.#uow.write(actor, (tx) => {
      const asset = found(tx.assets.get(id), "Asset", id);
      const category = found(tx.categories.get(request.categoryId), "Category", request.categoryId);
      asset.update(request, category, firstOpenMonth(tx), tx.now);
      return assetDto(asset, category);
    });
  }

  remove(actor: string, id: number): Promise<void> {
    return this.#uow.write(actor, (tx) => {
      const asset = found(tx.assets.get(id), "Asset", id);
      asset.ensureRemovable();
      tx.assets.remove(asset);
    });
  }

  disposalQuote(id: number, input: unknown): DisposalQuoteDto {
    const request = parse(disposalQuoteQuery, input);
    return this.#uow.read((tx) => {
      const asset = found(tx.assets.get(id), "Asset", id);
      const figures = asset.disposalOn(request.disposedOn, request.proceeds ?? 0, tx.periods.lastLocked(), tx.now);
      return { assetId: asset.id, number: asset.number, ...figures };
    });
  }

  dispose(actor: string, id: number, input: unknown): Promise<AssetDto> {
    const request = parse(disposeAssetRequest, input);
    return this.#uow.write(actor, (tx) => {
      const asset = found(tx.assets.get(id), "Asset", id);
      asset.dispose(request, tx.periods.lastLocked(), tx.actor, tx.now);
      return describe(tx, asset);
    });
  }
}

function firstOpenMonth(tx: Transaction<Repositories>): Month | null {
  const locked = tx.periods.lastLocked();
  return locked === null ? null : nextMonth(locked);
}

function describe(tx: Transaction<Repositories>, asset: Asset): AssetDto {
  return assetDto(asset, tx.categories.get(asset.state.categoryId));
}

function assetDto(asset: Asset, category: AssetCategory | undefined): AssetDto {
  const { id: _id, version: _version, ...state } = asset.state;
  return {
    id: asset.id,
    ...state,
    categoryCode: category?.code ?? "",
    bookValue: asset.bookValue,
    disposalResult: state.gainOrLoss === null ? null : resultOf(state.gainOrLoss),
    allowedTransitions: asset.allowedTransitions,
  };
}
