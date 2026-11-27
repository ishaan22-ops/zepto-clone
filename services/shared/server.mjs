import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { verifyToken } from "./auth.mjs";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createService({ name, port, routes, health = () => ({ status: "ok" }) }) {
  const server = createServer(async (request, response) => {
    const requestId = request.headers["x-request-id"] || randomUUID();
    response.setHeader("x-request-id", requestId);
    response.setHeader("content-type", "application/json; charset=utf-8");
    const started = Date.now();

    try {
      const url = new URL(request.url || "/", "http://service.local");
      if (request.method === "GET" && (url.pathname === "/health/live" || url.pathname === "/health/ready")) {
        return send(response, 200, health());
      }

      const authorization = request.headers.authorization;
      const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
      const identity = verifyToken(token);
      if (!identity) throw new HttpError(401, "A valid bearer token is required");

      const route = routes.find((candidate) => candidate.method === request.method && candidate.pattern.test(url.pathname));
      if (!route) throw new HttpError(404, "Route not found");

      let body = {};
      if (request.method !== "GET" && request.method !== "HEAD") {
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 1024 * 1024) throw new HttpError(413, "Request body is too large");
          chunks.push(chunk);
        }
        if (size) {
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            throw new HttpError(400, "Request body must be valid JSON");
          }
        }
      }

      const match = route.pattern.exec(url.pathname);
      const result = await route.handler({
        body,
        identity,
        params: match?.groups || {},
        query: url.searchParams,
        requestId,
        headers: request.headers,
      });
      const hasResponseStatus = result && typeof result === "object" && Number.isInteger(result.status) && Object.hasOwn(result, "body");
      send(response, hasResponseStatus ? result.status : 200, hasResponseStatus ? result.body : result ?? {});
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(`[${name}] request ${requestId} failed:`, error.message);
      send(response, status, { error: status === 500 ? "Internal service error" : error.message, requestId });
    } finally {
      console.log(`[${name}] ${request.method} ${request.url} ${response.statusCode || 500} ${Date.now() - started}ms ${requestId}`);
    }
  });
  server.listen(port, "0.0.0.0", () => console.log(`[${name}] listening on ${port}`));
  return server;
}

function send(response, status, value) {
  if (response.writableEnded) return;
  const payload = JSON.stringify(value);
  response.writeHead(status, { "content-length": Buffer.byteLength(payload) });
  response.end(payload);
}
