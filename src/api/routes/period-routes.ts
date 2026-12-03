import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf } from "../http.js";

type MonthRoute = { Params: { month: string } };

export function periodRoutes(app: FastifyInstance, { periods }: Services): void {
  const base = "/api/periods";
  app.get(base, async (request) => periods.list(request.query));
  app.get<MonthRoute>(`${base}/:month`, async (request) => periods.get(request.params.month));
  app.get<MonthRoute>(`${base}/:month/preview`, async (request) => periods.preview(request.params.month));
  app.post<MonthRoute>(`${base}/:month/run`, async (request) => periods.run(actorOf(request), request.params.month));
  app.post<MonthRoute>(`${base}/:month/lock`, async (request) => periods.lock(actorOf(request), request.params.month));
}

export function reportRoutes(app: FastifyInstance, { reports }: Services): void {
  app.get("/api/register", async (request) => reports.register(request.query));
  app.get("/api/forecast", async (request) => reports.forecast(request.query));
  app.get("/api/disposals", async (request) => reports.disposals(request.query));
  app.get("/api/movements", async (request) => reports.movements(request.query));
}
