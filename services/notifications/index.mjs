import { openDatabase } from "../shared/db.mjs";
import { consume } from "../shared/messaging.mjs";
import { createService } from "../shared/server.mjs";

const db = openDatabase(process.env.DB_PATH || "./data/notifications.sqlite", `
  CREATE TABLE IF NOT EXISTS notifications (
    event_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

consume("notifications-payments", ["PaymentSucceeded", "PaymentFailed"], (event) => {
  const succeeded = event.type === "PaymentSucceeded";
  const message = succeeded
    ? `Order ${event.orderId.slice(0, 8)} is confirmed and being prepared.`
    : `Payment for order ${event.orderId.slice(0, 8)} did not go through. Please try again.`;
  db.prepare("INSERT OR IGNORE INTO notifications (event_id, user_id, order_id, type, message) VALUES (?, ?, ?, ?, ?)").run(
    event.eventId, event.userId, event.orderId, event.type, message,
  );
});

const routes = [{
  method: "GET",
  pattern: /^\/notifications$/,
  handler: ({ identity }) => ({
    items: db.prepare("SELECT event_id AS id, order_id AS orderId, type, message, created_at AS createdAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").all(identity.userId),
  }),
}];

createService({ name: "notifications", port: Number(process.env.PORT || 8105), routes });
