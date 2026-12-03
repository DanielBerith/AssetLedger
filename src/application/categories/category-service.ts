import { z } from "zod";
import { AssetCategory, type CategoryState } from "../../domain/categories/asset-category.js";
import { DepreciationMethods } from "../../domain/depreciation/depreciation.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, integer, object, oneOf, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork } from "../repositories.js";

const defaults = {
  name: text(AssetCategory.NameMaxLength),
  method: oneOf(DepreciationMethods),
  lifeMonths: integer(1, AssetCategory.MaxLifeMonths),
};

const createCategoryRequest = object({ code: code(AssetCategory.CodeMaxLength), ...defaults });

const updateCategoryRequest = object(defaults);

const categoryQuery = z.object({ search: query.text(), isActive: query.boolean(), ...pagingShape });

export interface CategoryDto extends Omit<CategoryState, "version"> {
  assets: number;
}

export class CategoryService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<CategoryDto> {
    const filter = parse(categoryQuery, input);
    return this.#uow.read((tx) => {
      const page = tx.categories.list(filter);
      const counts = tx.categories.assetCounts(page.items.map((c) => c.id));
      return mapPage(page, (c) => categoryDto(c, counts.get(c.id)));
    });
  }

  get(id: number): CategoryDto {
    return this.#uow.read((tx) => categoryDto(found(tx.categories.get(id), "Category", id), tx.categories.assetCounts([id]).get(id)));
  }

  create(actor: string, input: unknown): Promise<CategoryDto> {
    const request = parse(createCategoryRequest, input);
    return this.#uow.write(actor, (tx) => {
      const category = AssetCategory.create(request.code, request.name, request.method, request.lifeMonths, tx.now);
      if (tx.categories.codeTaken(category.code)) {
        throw new ConflictError(`Category code ${category.code} is already in use.`);
      }
      tx.categories.add(category);
      tx.save();
      return categoryDto(category);
    });
  }

  update(actor: string, id: number, input: unknown): Promise<CategoryDto> {
    const request = parse(updateCategoryRequest, input);
    return this.#change(actor, id, (category) => category.update(request.name, request.method, request.lifeMonths));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<CategoryDto> {
    return this.#change(actor, id, (category) => category.setActive(isActive));
  }

  #change(actor: string, id: number, change: (category: AssetCategory) => void): Promise<CategoryDto> {
    return this.#uow.write(actor, (tx) => {
      const category = found(tx.categories.get(id), "Category", id);
      change(category);
      return categoryDto(category, tx.categories.assetCounts([id]).get(id));
    });
  }
}

function categoryDto(category: AssetCategory, assets = 0): CategoryDto {
  const { id: _id, version: _version, ...state } = category.state;
  return { id: category.id, ...state, assets };
}
