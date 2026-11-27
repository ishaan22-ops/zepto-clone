import { openDatabase, addOutbox, inTransaction } from "../shared/db.mjs";
import { consume, newEventId, startOutbox } from "../shared/messaging.mjs";
import { createService } from "../shared/server.mjs";

const db = openDatabase(process.env.DB_PATH || "./data/payments.sqlite", `
  CREATE TABLE IF NOT EXISTS payments (
    order_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);
addOutbox(db);

consume("payments-orders", ["OrderPlaced"], (order) => {
  const status = order.paymentMethod === "demo_decline" ? "FAILED" : "SUCCEEDED";
  const eventType = status === "SUCCEEDED" ? "PaymentSucceeded" : "PaymentFailed";
  const eventId = newEventId();
  const savePayment = () => inTransaction(db, () => {
    const inserted = db.prepare("INSERT OR IGNORE INTO payments (order_id, user_id, amount_cents, status) VALUES (?, ?, ?, ?)").run(
      order.orderId, order.userId, order.totalCents, status,
    );
    if (inserted.changes) {
      const event = JSON.stringify({ eventId, type: eventType, orderId: order.orderId, userId: order.userId, amountCents: order.totalCents });
      db.prepare("INSERT INTO outbox (id, event_type, payload) VALUES (?, ?, ?)").run(eventId, eventType, event);
    }
  });
  savePayment();
});

const routes = [{
  method: "GET",
  pattern: /^\/payments$/,
  handler: ({ identity, query }) => {
    const orderId = query.get("orderId");
    const rows = orderId
      ? db.prepare("SELECT order_id AS orderId, amount_cents AS amountCents, status, created_at AS createdAt FROM payments WHERE user_id = ? AND order_id = ?").all(identity.userId, orderId)
      : db.prepare("SELECT order_id AS orderId, amount_cents AS amountCents, status, created_at AS createdAt FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").all(identity.userId);
    return { items: rows };
  },
}];

startOutbox(db, "payments");
createService({ name: "payments", port: Number(process.env.PORT || 8104), routes });
