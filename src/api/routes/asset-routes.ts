import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function categoryRoutes(app: FastifyInstance, { categories }: Services): void {
  const base = "/api/categories";
  app.get(base, async (request) => categories.list(request.query));
  app.get(`${base}/:id`, async (request) => categories.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await categories.create(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => categories.update(actorOf(request), idParam(request), request.body));
  app.post(`${base}/:id/activate`, async (request) => categories.setActive(actorOf(request), idParam(request), true));
  app.post(`${base}/:id/deactivate`, async (request) => categories.setActive(actorOf(request), idParam(request), false));
}

export function assetRoutes(app: FastifyInstance, { assets }: Services): void {
  const base = "/api/assets";
  app.get(base, async (request) => assets.list(request.query));
  app.get(`${base}/:id`, async (request) => assets.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await assets.register(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => assets.update(actorOf(request), idParam(request), request.body));
  app.delete(`${base}/:id`, async (request, reply) => {
    await assets.remove(actorOf(request), idParam(request));
    return reply.code(204).send();
  });
  app.get(`${base}/:id/schedule`, async (request) => assets.schedule(idParam(request)));
  app.get(`${base}/:id/depreciation`, async (request) => assets.entries(idParam(request), request.query));
  app.get(`${base}/:id/disposal-quote`, async (request) => assets.disposalQuote(idParam(request), request.query));
  app.post(`${base}/:id/dispose`, async (request) => assets.dispose(actorOf(request), idParam(request), request.body));
}
