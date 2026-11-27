import { openDatabase } from "../shared/db.mjs";
import { createService, HttpError } from "../shared/server.mjs";

const db = openDatabase(process.env.DB_PATH || "./data/cart.sqlite", `
  CREATE TABLE IF NOT EXISTS cart_items (
    user_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 50),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, product_id)
  )
`);

const routes = [
  {
    method: "GET",
    pattern: /^\/cart$/,
    handler: ({ identity }) => ({
      items: db.prepare("SELECT product_id AS productId, quantity FROM cart_items WHERE user_id = ? ORDER BY updated_at DESC").all(identity.userId),
    }),
  },
  {
    method: "POST",
    pattern: /^\/cart\/items$/,
    handler: ({ identity, body }) => {
      if (typeof body.productId !== "string" || !/^[a-z0-9-]{1,80}$/.test(body.productId)) throw new HttpError(400, "A valid productId is required");
      if (!Number.isInteger(body.quantity) || body.quantity < 1 || body.quantity > 50) throw new HttpError(400, "Quantity must be between 1 and 50");
      db.prepare(`
        INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)
        ON CONFLICT (user_id, product_id) DO UPDATE SET
          quantity = MIN(cart_items.quantity + excluded.quantity, 50),
          updated_at = datetime('now')
      `).run(identity.userId, body.productId, body.quantity);
      return { status: 201, body: { success: true } };
    },
  },
  {
    method: "DELETE",
    pattern: /^\/cart\/items\/(?<productId>[a-z0-9-]+)$/,
    handler: ({ identity, params }) => {
      db.prepare("DELETE FROM cart_items WHERE user_id = ? AND product_id = ?").run(identity.userId, params.productId);
      return { success: true };
    },
  },
  {
    method: "DELETE",
    pattern: /^\/cart$/,
    handler: ({ identity }) => {
      db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(identity.userId);
      return { success: true };
    },
  },
];

createService({ name: "cart", port: Number(process.env.PORT || 8102), routes });
