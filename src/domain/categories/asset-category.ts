import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import type { DepreciationMethod } from "../depreciation/depreciation.js";

export interface CategoryState {
  id: number;
  version: number;
  code: string;
  name: string;
  method: DepreciationMethod;
  lifeMonths: number;
  isActive: boolean;
  createdAt: Date;
}

/** The defaults are copied to an asset when it is registered; changing them leaves existing assets as they are. */
export class AssetCategory extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly MaxLifeMonths = 600;

  readonly state: Readonly<CategoryState>;
  readonly #state: CategoryState;

  private constructor(state: CategoryState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, name: string, method: DepreciationMethod, lifeMonths: number, now: Date): AssetCategory {
    const category = new AssetCategory({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", AssetCategory.CodeMaxLength),
      name: "",
      method,
      lifeMonths,
      isActive: true,
      createdAt: now,
    });
    category.update(name, method, lifeMonths);
    return category;
  }

  static restore(state: CategoryState): AssetCategory {
    return new AssetCategory(state);
  }

  get code(): string {
    return this.#state.code;
  }

  update(name: string, method: DepreciationMethod, lifeMonths: number): void {
    this.#state.name = Guard.text(name, "Name", AssetCategory.NameMaxLength);
    this.#state.method = method;
    this.#state.lifeMonths = Guard.range(lifeMonths, "Useful life", 1, AssetCategory.MaxLifeMonths);
  }

  setActive(isActive: boolean): void {
    if (this.#state.isActive === isActive) {
      throw new BusinessRuleError(
        isActive ? "category_already_active" : "category_already_inactive",
        `Category ${this.code} is already ${isActive ? "active" : "inactive"}.`,
      );
    }
    this.#state.isActive = isActive;
  }

  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("category_inactive", `Category ${this.code} is inactive and cannot take assets.`);
    }
  }
}
