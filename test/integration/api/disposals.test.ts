import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AssetDisposed } from "../../../src/domain/assets/asset-events.js";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("disposing of an asset", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("charges the last days and calculates the gain", async () => {
    const asset = await t.api.asset();
    await t.api.run("2026-01", "2026-02");
    const sold = ok(await t.api.as("user2").postDisposal(asset.id));
    expect(sold).toMatchObject({
      status: "Disposed",
      accumulated: 2_290.32,
      bookValue: 9_709.68,
      proceeds: 10_000,
      gainOrLoss: 290.32,
      disposalResult: "Gain",
      disposedBy: "user2",
      allowedTransitions: [],
    });
    const entries = await t.client.getOk(`/api/assets/${asset.id}/depreciation`);
    expect(entries.items[0]).toMatchObject({ month: "2026-03", kind: "Disposal", amount: 290.32 });
    expect(t.events.received<AssetDisposed>("AssetDisposed")).toMatchObject([
      { assetId: asset.id, assetNumber: asset.number, disposedOn: "2026-03-10", kind: "Sold", gainOrLoss: 290.32 },
    ]);
  });

  it("gives a loss when nothing comes back", async () => {
    const asset = await t.api.asset();
    await t.api.run("2026-01", "2026-02");
    const lost = ok(await t.api.postDisposal(asset.id, { kind: "Lost", proceeds: 0, disposedOn: "2026-03-01" }));
    expect([lost.gainOrLoss, lost.disposalResult]).toEqual([-10_000, "Loss"]);
  });

  it("can be quoted first without changing the asset", async () => {
    const asset = await t.api.asset();
    await t.api.run("2026-01", "2026-02");
    const quote = await t.client.getOk(`/api/assets/${asset.id}/disposal-quote?disposedOn=2026-03-10&proceeds=9709.68`);
    expect(quote).toMatchObject({ number: asset.number, finalCharge: 290.32, bookValue: 9_709.68, gainOrLoss: 0, result: "BreakEven" });
    expect((await t.api.getAsset(asset.id)).status).toBe("InUse");
    expect(fieldErrors(problem(await t.client.get(`/api/assets/${asset.id}/disposal-quote`), 400), "disposedOn")).toEqual(["Required."]);
  });

  it("is refused in a posted or locked month, or before earlier months are posted", async () => {
    const asset = await t.api.asset();
    expect(problem(await t.api.postDisposal(asset.id), 422)).toMatchObject({
      code: "earlier_months_not_posted",
      detail: `Post depreciation through 2026-02 before disposing of asset ${asset.number} in 2026-03.`,
    });
    await t.api.run("2026-01", "2026-02");
    expect(problem(await t.api.postDisposal(asset.id, { disposedOn: "2026-02-10" }), 422).code).toBe("month_already_posted");
    await t.api.lock("2026-01", "2026-02");
    expect(problem(await t.api.postDisposal(asset.id, { disposedOn: "2026-02-10" }), 422)).toMatchObject({
      code: "period_locked",
      detail: "2026-02 is locked; the first open day is 2026-03-01.",
    });
  });

  it("happens once", async () => {
    const asset = await t.api.asset({ purchaseDate: "2026-03-02" });
    ok(await t.api.postDisposal(asset.id));
    expect(problem(await t.api.postDisposal(asset.id), 409).code).toBe("invalid_status_transition");
  });

  it("keeps the asset out of later runs", async () => {
    const sold = await t.api.asset({ purchaseDate: "2026-03-02" });
    const kept = await t.api.asset({ purchaseDate: "2026-03-01" });
    ok(await t.api.postDisposal(sold.id));
    t.api.moveTo("2026-04-01T08:00:00Z");
    const run = await t.api.run("2026-03");
    expect(run.lines.map((line: any) => line.assetId)).toEqual([kept.id]);
    expect(await t.client.getOk("/api/periods/2026-03")).toMatchObject({ assets: 2, amount: 1_258.06, onDisposals: 258.06 });
  });

  it("reports invalid fields", async () => {
    const asset = await t.api.asset();
    const body = problem(await t.api.postDisposal(asset.id, { disposedOn: "soon", kind: "Donated", proceeds: -5, reason: "" }), 400);
    expect(body.errors).toEqual({
      disposedOn: ["Must be a date in the form yyyy-mm-dd."],
      kind: ["Must be one of: Sold, Scrapped, Lost."],
      proceeds: ["Must be at least 0."],
      reason: ["Required."],
    });
  });

  it("is summed up per kind", async () => {
    const first = await t.api.asset({ purchaseDate: "2026-03-01", cost: 3_100 });
    const second = await t.api.asset({ purchaseDate: "2026-03-01", cost: 3_100 });
    ok(await t.api.postDisposal(first.id, { disposedOn: "2026-03-01", proceeds: 4_000 }));
    ok(await t.api.postDisposal(second.id, { disposedOn: "2026-03-05", kind: "Scrapped", proceeds: 100 }));
    const summary = await t.client.getOk("/api/disposals?from=2026-03-01&to=2026-03-31");
    expect(summary).toMatchObject({ assets: 2, proceeds: 4_100, gains: 900, losses: 2_966.67, net: -2_066.67 });
    expect(summary.kinds.map((k: any) => [k.kind, k.assets, k.net])).toEqual([
      ["Scrapped", 1, -2_966.67],
      ["Sold", 1, 900],
    ]);
    expect((await t.client.getOk("/api/disposals?from=2026-03-02&to=2026-03-31")).assets).toBe(1);
    expect(fieldErrors(problem(await t.client.get("/api/disposals?from=2026-03-02&to=2026-03-01"), 400), "to")).toEqual(["Must be on or after from."]);
  });
});
