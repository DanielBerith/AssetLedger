import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AssetFullyDepreciated } from "../../../src/domain/assets/asset-events.js";
import type { DepreciationPosted } from "../../../src/domain/periods/depreciation-period.js";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the monthly depreciation run", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("charges every asset in use and reports the total", async () => {
    const first = await t.api.asset({ number: "FA-1" });
    const second = await t.api.asset({ number: "FA-2", cost: 24_000, purchaseDate: "2026-01-16" });
    const run = await t.api.run("2026-01");
    expect(run).toEqual({
      month: "2026-01",
      assets: 2,
      amount: 2_032.26,
      lines: [
        { assetId: first.id, number: "FA-1", description: "Laptop", amount: 1_000, catchUp: 0, bookValue: 11_000 },
        { assetId: second.id, number: "FA-2", description: "Laptop", amount: 1_032.26, catchUp: 0, bookValue: 22_967.74 },
      ],
    });
    expect(t.events.received<DepreciationPosted>("DepreciationPosted")).toMatchObject([{ month: "2026-01", run: 1, assets: 2, amount: 2_032.26 }]);
  });

  it("never posts the same month twice", async () => {
    const asset = await t.api.asset();
    await t.api.run("2026-01");
    expect(await t.api.run("2026-01")).toEqual({ month: "2026-01", assets: 0, amount: 0, lines: [] });
    expect((await t.api.getAsset(asset.id)).accumulated).toBe(1_000);
    expect(await t.client.getOk("/api/periods/2026-01")).toMatchObject({ runs: 2, assets: 1, amount: 1_000 });
    expect(t.events.received("DepreciationPosted")).toHaveLength(1);
  });

  it("adds an asset registered after the first run when run again", async () => {
    await t.api.asset();
    await t.api.run("2026-01");
    const late = await t.api.asset();
    expect((await t.client.getOk("/api/periods/2026-01")).unposted).toBe(1);
    const run = await t.api.run("2026-01");
    expect(run.lines.map((line: any) => line.assetId)).toEqual([late.id]);
    expect((await t.client.getOk("/api/periods/2026-01")).unposted).toBe(0);
  });

  it("can be previewed without posting", async () => {
    const asset = await t.api.asset();
    const preview = await t.client.getOk("/api/periods/2026-02/preview");
    expect(preview).toMatchObject({ month: "2026-02", assets: 1, amount: 2_000, lines: [{ assetId: asset.id, catchUp: 1_000 }] });
    expect((await t.api.getAsset(asset.id)).accumulated).toBe(0);
    problem(await t.client.get("/api/periods/2026-02"), 404);
  });

  it("goes month by month and waits for the month to end", async () => {
    await t.api.asset();
    expect(problem(await t.client.post("/api/periods/2026-03/run"), 422).code).toBe("period_not_ended");
    await t.api.run("2026-01");
    t.api.moveTo("2026-04-01T08:00:00Z");
    expect(problem(await t.client.post("/api/periods/2026-03/run"), 422)).toMatchObject({
      code: "earlier_period_not_posted",
      detail: "Post 2026-02 before 2026-03.",
    });
    expect(problem(await t.client.get("/api/periods/2025-12/preview"), 422).code).toBe("period_before_first");
    expect((await t.api.run("2026-02", "2026-03")).amount).toBe(1_000);
  });

  it("marks an asset fully depreciated at its residual value and leaves it there", async () => {
    const asset = await t.api.asset({ purchaseDate: "2025-03-01", residualValue: 1_200 });
    await t.api.run("2026-01");
    expect((await t.api.getAsset(asset.id)).status).toBe("InUse");
    await t.api.run("2026-02");
    expect(await t.api.getAsset(asset.id)).toMatchObject({ status: "FullyDepreciated", bookValue: 1_200, accumulated: 10_800 });
    expect(t.events.received<AssetFullyDepreciated>("AssetFullyDepreciated")).toMatchObject([{ assetId: asset.id, month: "2026-02" }]);
    t.api.moveTo("2026-04-01T08:00:00Z");
    expect((await t.api.run("2026-03")).assets).toBe(0);
  });

  it("calls a malformed month a bad request", async () => {
    for (const url of ["/api/periods/2026-13/run", "/api/periods/march/lock"]) {
      expect(fieldErrors(problem(await t.client.post(url), 400), "month")).toEqual(["Must be a month in the form yyyy-mm."]);
    }
    expect(fieldErrors(problem(await t.client.get("/api/periods/1999-12"), 400), "month")).toEqual(["Must be between 2000-01-01 and 2100-12-31."]);
  });
});

describe("locking a month", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
    await t.api.asset();
    await t.api.run("2026-01", "2026-02");
  });

  afterEach(async () => {
    await t.close();
  });

  it("ends its runs", async () => {
    expect(await t.api.as("user2").lock("2026-01")).toMatchObject({ status: "Locked", lockedBy: "user2", lockedAt: "2026-03-16T09:00:00.000Z" });
    expect(problem(await t.client.post("/api/periods/2026-01/run"), 422).code).toBe("period_locked");
    expect(problem(await t.client.get("/api/periods/2026-01/preview"), 422).code).toBe("period_locked");
    expect(problem(await t.client.post("/api/periods/2026-01/lock"), 409).code).toBe("invalid_status_transition");
  });

  it("goes in order", async () => {
    expect(problem(await t.client.post("/api/periods/2026-02/lock"), 422)).toMatchObject({
      code: "earlier_period_unlocked",
      detail: "Lock 2026-01 before 2026-02.",
    });
  });

  it("waits for every asset in it to be posted", async () => {
    await t.api.asset({ purchaseDate: "2026-01-20" });
    expect(problem(await t.client.post("/api/periods/2026-01/lock"), 422)).toMatchObject({
      code: "assets_not_posted",
      detail: "1 asset was registered after the last run for 2026-01; run it again first.",
    });
    await t.api.run("2026-01");
    await t.api.lock("2026-01");
  });

  it("needs the month to be posted", async () => {
    expect(problem(await t.client.post("/api/periods/2026-03/lock"), 404).detail).toBe("Period 2026-03 was not found.");
  });

  it("sends an asset found later to the first open month, with its missed months caught up there", async () => {
    await t.api.lock("2026-01", "2026-02");
    const found = await t.api.asset({ purchaseDate: "2026-01-01" });
    expect(found.registeredIn).toBe("2026-03");
    expect((await t.client.getOk("/api/periods/2026-02")).unposted).toBe(0);
    t.api.moveTo("2026-04-02T08:00:00Z");
    const run = await t.api.run("2026-03");
    expect(run.lines.find((line: any) => line.assetId === found.id)).toMatchObject({ amount: 3_000, catchUp: 2_000 });
    expect(await t.client.getOk("/api/periods/2026-03")).toMatchObject({ amount: 4_000, catchUp: 2_000 });
  });

  it("shows in the list of periods", async () => {
    await t.api.lock("2026-01");
    const months = async (query: string) => (await t.client.getOk(`/api/periods?${query}`)).items.map((p: any) => p.month);
    expect(await months("")).toEqual(["2026-02", "2026-01"]);
    expect(await months("status=locked")).toEqual(["2026-01"]);
    expect(await months("year=2026")).toEqual(["2026-02", "2026-01"]);
    expect(await months("year=2025")).toEqual([]);
    expect(ok(await t.client.get("/api/periods?pageSize=1")).totalPages).toBe(2);
  });
});
