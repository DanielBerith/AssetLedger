import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("reports", () => {
  let t: TestApp;
  let computers: any;
  let vehicles: any;

  beforeEach(async () => {
    t = await startApp();
    vehicles = await t.api.category({ code: "VEH", name: "Vehicles" });
    computers = await t.api.category({ code: "IT", name: "Computers" });
    await t.api.asset({ number: "FA-1", categoryId: computers.id });
    await t.api.asset({ number: "FA-2", categoryId: vehicles.id, cost: 120_000, purchaseDate: "2026-02-01" });
    const sold = await t.api.asset({ number: "FA-3", categoryId: computers.id, cost: 6_000 });
    await t.api.run("2026-01", "2026-02");
    ok(await t.api.postDisposal(sold.id, { disposedOn: "2026-03-01", proceeds: 5_000 }));
  });

  afterEach(async () => {
    await t.close();
  });

  it("show the register at the end of a month", async () => {
    const register = await t.client.getOk("/api/register?month=2026-02");
    expect(register.items.map((l: any) => [l.number, l.categoryCode, l.cost, l.accumulated, l.bookValue])).toEqual([
      ["FA-1", "IT", 12_000, 2_000, 10_000],
      ["FA-2", "VEH", 120_000, 10_000, 110_000],
      ["FA-3", "IT", 6_000, 1_000, 5_000],
    ]);
    expect(register.totals).toEqual({ assets: 3, cost: 138_000, accumulated: 13_000, bookValue: 125_000 });
    expect(register.categories.map((c: any) => [c.categoryCode, c.categoryName, c.assets, c.bookValue])).toEqual([
      ["IT", "Computers", 2, 15_000],
      ["VEH", "Vehicles", 1, 110_000],
    ]);
  });

  it("show the current register without the assets disposed of", async () => {
    const register = await t.client.getOk("/api/register");
    expect([register.month, register.totals.assets, register.totalCount]).toEqual(["2026-03", 2, 2]);
  });

  it("keep the totals when the register is paged, and follow its filters", async () => {
    const paged = await t.client.getOk("/api/register?month=2026-02&pageSize=1&page=2");
    expect([paged.items.length, paged.items[0].number, paged.totals.assets, paged.totalPages]).toEqual([1, "FA-2", 3, 3]);
    expect((await t.client.getOk(`/api/register?month=2026-02&categoryId=${vehicles.id}`)).totals.cost).toBe(120_000);
    expect((await t.client.getOk("/api/register?month=2026-02&search=fa-3")).totals.cost).toBe(6_000);
    expect((await t.client.getOk("/api/register?month=2026-01")).totals).toMatchObject({ assets: 2, accumulated: 1_500 });
  });

  it("show how cost and depreciation moved", async () => {
    const report = await t.client.getOk("/api/movements?from=2026-02&to=2026-03");
    expect(report.categories.map((c: any) => [c.categoryCode, c.cost, c.depreciation])).toEqual([
      ["IT", { opening: 18_000, additions: 0, disposals: 6_000, closing: 12_000 }, { opening: 1_500, additions: 1_500, disposals: 1_000, closing: 2_000 }],
      ["VEH", { opening: 0, additions: 120_000, disposals: 0, closing: 120_000 }, { opening: 0, additions: 10_000, disposals: 0, closing: 10_000 }],
    ]);
    expect((await t.client.getOk(`/api/movements?from=2026-02&to=2026-03&categoryId=${vehicles.id}`)).categories).toHaveLength(1);
  });

  it("forecast the coming runs from the next month to post", async () => {
    const report = await t.client.getOk("/api/forecast?months=2");
    expect(report).toMatchObject({ months: ["2026-03", "2026-04"], amounts: [11_000, 11_000], total: 22_000 });
    expect(report.categories.map((c: any) => [c.categoryCode, c.total])).toEqual([
      ["IT", 2_000],
      ["VEH", 20_000],
    ]);
    expect((await t.client.getOk(`/api/forecast?categoryId=${computers.id}`)).months).toHaveLength(12);
  });

  it("agree with what the next run posts", async () => {
    const { amounts } = await t.client.getOk("/api/forecast?months=1");
    t.api.moveTo("2026-04-01T08:00:00Z");
    expect((await t.api.run("2026-03")).amount).toBe(amounts[0]);
  });

  it("check their months", async () => {
    expect(fieldErrors(problem(await t.client.get("/api/movements?from=2026-03&to=2026-02"), 400), "to")).toEqual(["Must be on or after from."]);
    expect(fieldErrors(problem(await t.client.get("/api/movements?from=2026-03"), 400), "to")).toEqual(["Required."]);
    expect(fieldErrors(problem(await t.client.get("/api/register?month=2026-3"), 400), "month")).toEqual(["Must be a month in the form yyyy-mm."]);
    expect(fieldErrors(problem(await t.client.get("/api/forecast?months=61"), 400), "months")).toEqual(["Must be between 1 and 60."]);
  });
});
