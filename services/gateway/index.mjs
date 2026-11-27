import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { signToken, verifyToken } from "../shared/auth.mjs";

const port = Number(process.env.PORT || 8080);
const services = {
  catalog: process.env.CATALOG_URL || "http://localhost:8101",
  cart: process.env.CART_URL || "http://localhost:8102",
  orders: process.env.ORDERS_URL || "http://localhost:8103",
  payments: process.env.PAYMENTS_URL || "http://localhost:8104",
  notifications: process.env.NOTIFICATIONS_URL || "http://localhost:8105",
  chat: process.env.CHATBOT_URL || "http://localhost:8106",
};
const breakers = new Map(Object.keys(services).map((name) => [name, { failures: 0, openUntil: 0, probeInFlight: false }]));
const catalogCache = { path: "", body: null, expiresAt: 0 };

function send(response, status, value, requestId) {
  const body = JSON.stringify(value);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body), "x-request-id": requestId });
  response.end(body);
}

async function proxy(service, path, request, requestId) {
  const breaker = breakers.get(service);
  const isCatalogRead = service === "catalog" && request.method === "GET" && /^\/products(?:\?|$)/.test(path);
  if (breaker.openUntil > Date.now()) {
    if (isCatalogRead && catalogCache.path === path && catalogCache.body && catalogCache.expiresAt > Date.now()) return { status: 200, body: catalogCache.body, degraded: true };
    return { status: 503, body: { error: "Service temporarily unavailable", degraded: true } };
  }
  if (breaker.openUntil && breaker.openUntil <= Date.now()) {
    if (breaker.probeInFlight) return { status: 503, body: { error: "Service recovery check in progress", degraded: true } };
    breaker.probeInFlight = true;
  }

  const headers = { "x-request-id": requestId };
  if (request.headers.authorization) headers.authorization = request.headers.authorization;
  if (request.headers["idempotency-key"]) headers["idempotency-key"] = request.headers["idempotency-key"];
  if (request.method !== "GET" && request.method !== "HEAD") headers["content-type"] = "application/json";

  try {
    const upstream = await fetch(`${services[service]}${path}`, {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(1800),
    });
    const text = await upstream.text();
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { body = { error: "Invalid response from service" }; }
    if (upstream.status >= 500) throw new Error(`upstream returned ${upstream.status}`);
    breaker.failures = 0;
    breaker.openUntil = 0;
    if (isCatalogRead && upstream.ok) {
      catalogCache.path = path;
      catalogCache.body = body;
      catalogCache.expiresAt = Date.now() + 30_000;
    }
    return { status: upstream.status, body };
  } catch (error) {
    breaker.failures += 1;
    if (breaker.failures >= 3 || breaker.openUntil) breaker.openUntil = Date.now() + 10_000;
    console.error(`[gateway] ${service} request ${requestId} failed: ${error.message}`);
    if (isCatalogRead && catalogCache.path === path && catalogCache.body && catalogCache.expiresAt > Date.now()) {
      return { status: 200, body: catalogCache.body, degraded: true };
    }
    return { status: 503, body: { error: `${service} is temporarily unavailable`, degraded: true } };
  } finally {
    breaker.probeInFlight = false;
  }
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1024 * 1024) throw Object.assign(new Error("Request body is too large"), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Request body must be valid JSON"), { status: 400 }); }
}

const server = createServer(async (request, response) => {
  const requestId = request.headers["x-request-id"] || randomUUID();
  const started = Date.now();
  try {
    const url = new URL(request.url || "/", "http://gateway.local");
    if (request.method === "GET" && url.pathname === "/health/live") return send(response, 200, { status: "ok" }, requestId);
    if (request.method === "GET" && ["/health/ready", "/api/v1/health/ready"].includes(url.pathname)) {
      const results = await Promise.all(Object.entries(services).map(async ([name, base]) => {
        try {
          const result = await fetch(`${base}/health/ready`, { signal: AbortSignal.timeout(700) });
          return [name, result.ok];
        } catch { return [name, false]; }
      }));
      const checks = Object.fromEntries(results);
      return send(response, Object.values(checks).every(Boolean) ? 200 : 503, { status: Object.values(checks).every(Boolean) ? "ready" : "degraded", checks }, requestId);
    }
    if (request.method === "POST" && url.pathname === "/api/v1/auth/demo") {
      if (process.env.ALLOW_DEMO_AUTH !== "true") return send(response, 404, { error: "Not found" }, requestId);
      return send(response, 200, { accessToken: signToken("demo-shopper"), tokenType: "Bearer", expiresIn: 3600 }, requestId);
    }

    const identity = verifyToken(request.headers.authorization?.startsWith("Bearer ") ? request.headers.authorization.slice(7) : "");
    if (!identity) return send(response, 401, { error: "A valid bearer token is required", requestId }, requestId);
    const match = /^\/api\/v1\/(?<service>catalog|cart|orders|payments|notifications|chat)(?<path>\/.*)?$/.exec(url.pathname);
    if (!match) return send(response, 404, { error: "Route not found", requestId }, requestId);
    if (!["GET", "POST", "DELETE"].includes(request.method)) return send(response, 405, { error: "Method not allowed", requestId }, requestId);
    const body = request.method === "GET" ? {} : await readJson(request);
    const servicePath = match.groups.path || "/";
    const servicePrefix = ["catalog", "chat"].includes(match.groups.service) ? "" : `/${match.groups.service}`;
    const downstreamPath = servicePath === "/" ? servicePrefix || "/" : `${servicePrefix}${servicePath}`;
    const path = `${downstreamPath}${url.search}`;
    const result = await proxy(match.groups.service, path, { method: request.method, headers: request.headers, body }, requestId);
    if (result.degraded) response.setHeader("x-service-degraded", "true");
    return send(response, result.status, result.body, requestId);
  } catch (error) {
    const status = error.status || 500;
    if (status === 500) console.error(`[gateway] request ${requestId} failed: ${error.message}`);
    return send(response, status, { error: status === 500 ? "Internal gateway error" : error.message, requestId }, requestId);
  } finally {
    console.log(`[gateway] ${request.method} ${request.url} ${response.statusCode || 500} ${Date.now() - started}ms ${requestId}`);
  }
});

server.listen(port, "0.0.0.0", () => console.log(`[gateway] listening on ${port}`));
