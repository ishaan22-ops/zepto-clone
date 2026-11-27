import { randomUUID } from "node:crypto";
import { openDatabase, addOutbox, inTransaction } from "../shared/db.mjs";
import { consume, newEventId, startOutbox } from "../shared/messaging.mjs";
import { createService, HttpError } from "../shared/server.mjs";

const db = openDatabase(process.env.DB_PATH || "./data/orders.sqlite", `
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    items TEXT NOT NULL,
    address TEXT NOT NULL,
    total_cents INTEGER NOT NULL,
    status TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, idempotency_key)
  )
`);
addOutbox(db);

async function getServiceJson(base, path, authorization) {
  try {
    const response = await fetch(`${base}${path}`, {
      headers: { authorization },
      signal: AbortSignal.timeout(1200),
    });
    if (!response.ok) throw new Error(`upstream returned ${response.status}`);
    return await response.json();
  } catch {
    throw new HttpError(503, "Checkout could not reach a required service; please retry");
  }
}

function publicOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    items: JSON.parse(row.items),
    address: row.address,
    totalCents: row.total_cents,
    status: row.status,
    paymentMethod: row.payment_method,
    createdAt: row.created_at,
  };
}

const routes = [
  {
    method: "POST",
    pattern: /^\/orders$/,
    handler: async ({ identity, body, headers }) => {
      const address = typeof body.address === "string" ? body.address.trim() : "";
      if (address.length < 8 || address.length > 240) throw new HttpError(400, "Enter a delivery address between 8 and 240 characters");
      const paymentMethod = body.paymentMethod || "card";
      if (!["card", "demo_decline"].includes(paymentMethod)) throw new HttpError(400, "Unsupported payment method");

      const idempotencyKey = headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 100) {
        throw new HttpError(400, "A valid Idempotency-Key header is required");
      }
      const existing = db.prepare("SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?").get(identity.userId, idempotencyKey);
      if (existing) return { status: 200, body: publicOrder(existing) };

      const authorization = headers.authorization;
      const [cart, catalog] = await Promise.all([
        getServiceJson(process.env.CART_URL || "http://localhost:8102", "/cart", authorization),
        getServiceJson(process.env.CATALOG_URL || "http://localhost:8101", "/products", authorization),
      ]);
      if (!cart.items?.length) throw new HttpError(400, "Your cart is empty");
      const byId = new Map(catalog.items.map((product) => [product.id, product]));
      const items = cart.items.map(({ productId, quantity }) => {
        const product = byId.get(productId);
        if (!product || product.stock < quantity) throw new HttpError(409, "An item in your cart is unavailable; refresh your cart");
        return { productId, name: product.name, quantity, unitPriceCents: product.priceCents };
      });
      const totalCents = items.reduce((total, item) => total + item.unitPriceCents * item.quantity, 0);
      const id = randomUUID();
      const eventId = newEventId();
      const payload = JSON.stringify({ eventId, orderId: id, userId: identity.userId, totalCents, items, paymentMethod });
      const placeOrder = () => inTransaction(db, () => {
        db.prepare("INSERT INTO orders (id, user_id, idempotency_key, items, address, total_cents, status, payment_method) VALUES (?, ?, ?, ?, ?, ?, 'PAYMENT_PENDING', ?)").run(id, identity.userId, idempotencyKey, JSON.stringify(items), address, totalCents, paymentMethod);
        db.prepare("INSERT INTO outbox (id, event_type, payload) VALUES (?, 'OrderPlaced', ?)").run(eventId, payload);
      });
      try {
        placeOrder();
      } catch (error) {
        const duplicate = db.prepare("SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?").get(identity.userId, idempotencyKey);
        if (duplicate) return { status: 200, body: publicOrder(duplicate) };
        throw error;
      }
      return { status: 202, body: publicOrder(db.prepare("SELECT * FROM orders WHERE id = ?").get(id)) };
    },
  },
  {
    method: "GET",
    pattern: /^\/orders$/,
    handler: ({ identity }) => ({
      items: db.prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").all(identity.userId).map(publicOrder),
    }),
  },
  {
    method: "GET",
    pattern: /^\/orders\/(?<id>[0-9a-f-]{36})$/,
    handler: ({ identity, params }) => {
      const order = db.prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?").get(params.id, identity.userId);
      if (!order) throw new HttpError(404, "Order not found");
      return publicOrder(order);
    },
  },
];

consume("orders-payments", ["PaymentSucceeded", "PaymentFailed"], (event) => {
  const status = event.type === "PaymentSucceeded" ? "CONFIRMED" : "PAYMENT_FAILED";
  db.prepare("UPDATE orders SET status = ? WHERE id = ? AND user_id = ?").run(status, event.orderId, event.userId);
});
startOutbox(db, "orders");
createService({ name: "orders", port: Number(process.env.PORT || 8103), routes });
