import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { found, type Repositories } from "../../../src/application/repositories.js";
import { AssetCategory } from "../../../src/domain/categories/asset-category.js";
import { DepreciationPeriod } from "../../../src/domain/periods/depreciation-period.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { EventRecorder } from "../support/client.js";
import { StartTime } from "../support/harness.js";

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("DepreciationPosted", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => {
      tx.categories.add(AssetCategory.create("IT", "Computers", "StraightLine", 36, tx.now));
    });
  });

  afterEach(() => {
    database.close();
  });

  const names = () => uow.read((tx) => tx.categories.list({}).items.map((c) => c.state.name));
  const audits = () => uow.read((tx) => tx.audit.list({}).totalCount);

  it("undoes everything and publishes nothing when the work fails", async () => {
    const work = uow.write("user1", (tx) => {
      const period = tx.periods.add(DepreciationPeriod.open("2026-02", tx.actor, tx.now));
      period.recordRun(1, 100, tx.actor, tx.now);
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect(uow.read((tx) => tx.periods.latest())).toBeUndefined();
    expect([audits(), recorder.events]).toEqual([1, []]);
  });

  it("publishes events once the work is saved", async () => {
    await uow.write("user1", (tx) => {
      tx.periods.add(DepreciationPeriod.open("2026-02", tx.actor, tx.now)).recordRun(1, 100, tx.actor, tx.now);
      expect(recorder.events).toEqual([]);
    });
    expect(recorder.received("DepreciationPosted")).toHaveLength(1);
  });

  it("refuses to save over a newer version", async () => {
    const work = uow.write("user1", (tx) => {
      const category = found(tx.categories.get(1), "Category", 1);
      database.db.run(sql`update asset_categories set version = version + 1 where id = 1`);
      category.update("Servers", "StraightLine", 48);
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(names()).toEqual(["Computers"]);
  });

  it("reports a duplicate key as a conflict", async () => {
    const work = uow.write("user1", (tx) => {
      tx.categories.add(AssetCategory.create("IT", "Computers again", "StraightLine", 36, tx.now));
    });
    await expect(work).rejects.toThrow("A record with the same key already exists.");
  });

  it("writes nothing for a record that did not change", async () => {
    await uow.write("user1", (tx) => found(tx.categories.get(1), "Category", 1).update("Computers", "StraightLine", 36));
    expect([audits(), uow.read((tx) => tx.categories.get(1)?.version)]).toEqual([1, 1]);
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => expect(tx.categories.get(1)).toBe(tx.categories.list({}).items[0]));
  });
});
