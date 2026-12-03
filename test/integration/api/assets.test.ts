import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("assets", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are registered with the category's terms", async () => {
    const category = await t.api.category({ code: "IT" });
    const response = await t.api.postAsset(category.id, { number: "fa-100", residualValue: 600 });
    const asset = created(response);
    expect(response.location).toBe(`/api/assets/${asset.id}`);
    expect(asset).toMatchObject({
      number: "FA-100",
      categoryCode: "IT",
      cost: 12_000,
      residualValue: 600,
      method: "StraightLine",
      lifeMonths: 12,
      bookValue: 12_000,
      registeredIn: "2026-01",
      status: "InUse",
      allowedTransitions: ["FullyDepreciated", "Disposed"],
    });
  });

  it("have unique numbers", async () => {
    const asset = await t.api.asset();
    const response = await t.api.postAsset(asset.categoryId, { number: asset.number.toLowerCase() });
    expect(problem(response, 409).detail).toBe(`Asset number ${asset.number} is already in use.`);
  });

  it("need an existing category", async () => {
    expect(problem(await t.api.postAsset(999), 404).detail).toBe("Category 999 was not found.");
  });

  it("report invalid fields", async () => {
    const category = await t.api.category();
    const body = problem(
      await t.api.postAsset(category.id, { cost: 0, residualValue: -1, purchaseDate: "2026-02-30", lifeMonths: 601, method: "None", description: null }),
      400,
    );
    expect(body.errors).toEqual({
      description: ["Required."],
      cost: ["Must be greater than 0."],
      purchaseDate: ["Must be a date in the form yyyy-mm-dd."],
      residualValue: ["Must be at least 0."],
      method: ["Must be one of: StraightLine, ReducingBalance."],
      lifeMonths: ["Must be between 1 and 600."],
    });
    expect(fieldErrors(problem(await t.api.postAsset(category.id, { cost: 10.005 }), 400), "cost")).toEqual(["Can have at most 2 decimals."]);
  });

  it("show their whole schedule and which months are posted", async () => {
    const asset = await t.api.asset({ purchaseDate: "2026-01-16" });
    await t.api.run("2026-01", "2026-02");
    const schedule = await t.client.getOk(`/api/assets/${asset.id}/schedule`);
    expect([schedule.lines.length, schedule.monthsLeft, schedule.postedThrough]).toEqual([13, 11, "2026-02"]);
    expect(schedule.lines.slice(0, 3)).toEqual([
      { month: "2026-01", openingValue: 12_000, charge: 516.13, accumulated: 516.13, bookValue: 11_483.87, isPosted: true },
      { month: "2026-02", openingValue: 11_483.87, charge: 1_000, accumulated: 1_516.13, bookValue: 10_483.87, isPosted: true },
      { month: "2026-03", openingValue: 10_483.87, charge: 1_000, accumulated: 2_516.13, bookValue: 9_483.87, isPosted: false },
    ]);
  });

  it("have nothing left to post in their schedule once disposed of", async () => {
    const asset = await t.api.asset({ purchaseDate: "2026-03-02" });
    ok(await t.api.postDisposal(asset.id));
    expect((await t.client.getOk(`/api/assets/${asset.id}/schedule`)).monthsLeft).toBe(0);
  });

  it("list the depreciation posted on them, newest first", async () => {
    const asset = await t.api.asset();
    await t.api.as("user3").run("2026-01", "2026-02");
    const entries = await t.client.getOk(`/api/assets/${asset.id}/depreciation`);
    expect(entries.items.map((e: any) => [e.month, e.kind, e.amount, e.bookValue, e.postedBy])).toEqual([
      ["2026-02", "Monthly", 1_000, 10_000, "user3"],
      ["2026-01", "Monthly", 1_000, 11_000, "user3"],
    ]);
    expect((await t.client.getOk(`/api/assets/${asset.id}/depreciation?pageSize=1&page=2`)).items[0].month).toBe("2026-01");
  });

  it("can change until depreciation is posted", async () => {
    const asset = await t.api.asset();
    const url = `/api/assets/${asset.id}`;
    const request = { description: "Workstation", categoryId: asset.categoryId, cost: 24_000, purchaseDate: "2026-01-01" };
    expect(ok(await t.client.put(url, request))).toMatchObject({ cost: 24_000, description: "Workstation" });
    await t.api.run("2026-01");
    expect(problem(await t.client.put(url, { ...request, cost: 30_000 }), 422).code).toBe("asset_already_depreciated");
    expect(ok(await t.client.put(url, { ...request, description: "Workstation, Employee 001" })).description).toBe("Workstation, Employee 001");
  });

  it("can be removed until depreciation is posted", async () => {
    const mistake = await t.api.asset();
    const response = await t.client.delete(`/api/assets/${mistake.id}`);
    expect([response.status, response.body]).toEqual([204, undefined]);
    problem(await t.client.get(`/api/assets/${mistake.id}`), 404);
    const asset = await t.api.asset();
    await t.api.run("2026-01");
    expect(problem(await t.client.delete(`/api/assets/${asset.id}`), 422).code).toBe("asset_already_depreciated");
  });

  it("are listed by number and filtered", async () => {
    const category = await t.api.category({ method: "ReducingBalance" });
    const other = await t.api.category();
    await t.api.asset({ number: "B-2", categoryId: category.id, description: "Van", purchaseDate: "2026-02-10" });
    await t.api.asset({ number: "A-1", categoryId: other.id, description: "Desk" });
    const sold = await t.api.asset({ number: "C-3", categoryId: other.id, purchaseDate: "2026-03-02" });
    ok(await t.api.postDisposal(sold.id));
    const numbers = async (query: string) => (await t.client.getOk(`/api/assets?${query}`)).items.map((a: any) => a.number);
    expect(await numbers("")).toEqual(["A-1", "B-2", "C-3"]);
    expect(await numbers("search=van")).toEqual(["B-2"]);
    expect(await numbers(`categoryId=${other.id}`)).toEqual(["A-1", "C-3"]);
    expect(await numbers("status=disposed")).toEqual(["C-3"]);
    expect(await numbers("method=reducingbalance")).toEqual(["B-2"]);
    expect(await numbers("purchasedFrom=2026-02-01&purchasedTo=2026-02-28")).toEqual(["B-2"]);
    expect(await numbers("disposalKind=sold&disposedFrom=2026-03-10&disposedTo=2026-03-10")).toEqual(["C-3"]);
    expect(await numbers("disposedFrom=2026-03-11")).toEqual([]);
  });
});
