import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

export const assetCategories = sqliteTable(
  "asset_categories",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    method: text("method").notNull(),
    lifeMonths: integer("life_months").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_asset_categories_code").on(t.code)],
);

export const assets = sqliteTable(
  "assets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    number: text("number").notNull(),
    description: text("description").notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => assetCategories.id),
    cost: real("cost").notNull(),
    purchaseDate: text("purchase_date").notNull(),
    residualValue: real("residual_value").notNull(),
    method: text("method").notNull(),
    lifeMonths: integer("life_months").notNull(),
    registeredIn: text("registered_in").notNull(),
    status: text("status").notNull(),
    accumulated: real("accumulated").notNull(),
    postedThrough: text("posted_through"),
    disposedOn: text("disposed_on"),
    disposalKind: text("disposal_kind"),
    proceeds: real("proceeds"),
    gainOrLoss: real("gain_or_loss"),
    disposalReason: text("disposal_reason"),
    disposedBy: text("disposed_by"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("ux_assets_number").on(t.number),
    index("ix_assets_category").on(t.categoryId),
    index("ix_assets_status_posted").on(t.status, t.postedThrough),
  ],
);

export const depreciationEntries = sqliteTable(
  "depreciation_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    assetId: integer("asset_id")
      .notNull()
      .references(() => assets.id),
    month: text("month").notNull(),
    kind: text("kind").notNull(),
    amount: real("amount").notNull(),
    catchUp: real("catch_up").notNull(),
    openingValue: real("opening_value").notNull(),
    bookValue: real("book_value").notNull(),
    postedBy: text("posted_by").notNull(),
    postedAt: text("posted_at").notNull(),
  },
  (t) => [uniqueIndex("ux_depreciation_entries_asset_month").on(t.assetId, t.month), index("ix_depreciation_entries_month").on(t.month)],
);

export const depreciationPeriods = sqliteTable(
  "depreciation_periods",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    month: text("month").notNull(),
    status: text("status").notNull(),
    runs: integer("runs").notNull(),
    lastRunAt: text("last_run_at").notNull(),
    lastRunBy: text("last_run_by").notNull(),
    lockedAt: text("locked_at"),
    lockedBy: text("locked_by"),
  },
  (t) => [uniqueIndex("ux_depreciation_periods_month").on(t.month)],
);
