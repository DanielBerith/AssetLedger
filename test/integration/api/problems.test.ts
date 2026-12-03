import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each([
    "/api/categories/99999",
    "/api/assets/99999",
    "/api/assets/99999/schedule",
    "/api/assets/99999/depreciation",
    "/api/assets/99999/disposal-quote?disposedOn=2026-03-01",
    "/api/periods/2026-01",
    "/api/assets/abc",
    "/api/assets/0",
  ])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/nothing-here"), 404).detail).toBe("No endpoint answers GET /api/nothing-here.");
  });

  it.each([
    ["/api/categories", '{"code":'],
    ["/api/assets", "[1,2]"],
    ["/api/assets", '"text"'],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/categories", "code=IT", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/assets?status=Lost", "status"],
    ["/api/assets?pageSize=101", "pageSize"],
    ["/api/assets?purchasedFrom=2026-03-02&purchasedTo=2026-03-01", "purchasedTo"],
    ["/api/assets?disposedFrom=2026-03-02&disposedTo=2026-03-01", "disposedTo"],
    ["/api/categories?isActive=maybe", "isActive"],
    ["/api/periods?year=1999", "year"],
    ["/api/periods?page=0", "page"],
    ["/api/register?categoryId=0", "categoryId"],
    ["/api/audit?action=Moved", "action"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code and a message for a broken rule", async () => {
    const category = await t.api.category();
    const body = problem(await t.api.postAsset(category.id, { residualValue: 12_000 }), 422);
    expect(body).toMatchObject({
      status: 422,
      title: "A business rule was broken.",
      code: "residual_not_below_cost",
      detail: "The residual value of 12,000.00 must be below the cost of 12,000.00.",
    });
  });
});
