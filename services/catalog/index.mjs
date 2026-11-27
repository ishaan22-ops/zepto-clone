import { inTransaction, openDatabase } from "../shared/db.mjs";
import { createService, HttpError } from "../shared/server.mjs";

const db = openDatabase(process.env.DB_PATH || "./data/catalog.sqlite", `
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
    image_url TEXT NOT NULL,
    stock INTEGER NOT NULL DEFAULT 100 CHECK(stock >= 0),
    active INTEGER NOT NULL DEFAULT 1
  )
`);

const products = [
  ["alphonso-mango", "Alphonso Mangoes", "Sun-ripened, sweet and wonderfully fragrant.", "Fruits", 12900, "photo-1553279768-865429fa0078", 45],
  ["avocado", "Ripe Avocados", "Creamy, ready-to-eat avocados. Pack of two.", "Fruits", 9900, "photo-1523049673857-eb18f1d7b578", 32],
  ["strawberries", "Fresh Strawberries", "Sweet, juicy berries picked at peak ripeness.", "Fruits", 8500, "photo-1464965911861-746a04b4bca6", 28],
  ["whole-milk", "Farm Fresh Milk", "Creamy whole milk, delivered chilled. 1 L.", "Dairy", 6800, "photo-1563636619-e9143da7973b", 65],
  ["greek-yogurt", "Greek Yogurt", "Thick, protein-rich plain yogurt. 400 g.", "Dairy", 11500, "photo-1488477181946-6428a0291777", 38],
  ["free-range-eggs", "Free-range Eggs", "A dozen golden-yolk eggs from happy hens.", "Dairy", 14500, "photo-1506976785307-8732e854ad03", 22],
  ["sourdough", "Artisan Sourdough", "Slow-fermented crusty loaf, baked this morning.", "Bakery", 12000, "photo-1585478259715-876a6a81fc08", 18],
  ["croissants", "Butter Croissants", "Flaky, golden, all-butter croissants. Pack of four.", "Bakery", 13500, "photo-1555507036-ab1f4038808a", 26],
  ["baby-spinach", "Baby Spinach", "Tender, washed leaves. Ready for salads. 200 g.", "Vegetables", 5900, "photo-1576045057995-568f588f82fb", 50],
  ["cherry-tomatoes", "Cherry Tomatoes", "Sweet, juicy tomatoes on the vine. 250 g.", "Vegetables", 4900, "photo-1546094096-0df4bcaaa337", 42],
  ["oat-milk", "Oat Milk", "Smooth barista-style oat milk. 1 L.", "Drinks", 7900, "photo-1550583724-b2692b85b150", 30],
  ["dark-chocolate", "Dark Chocolate", "Rich 70% cocoa, fair-trade chocolate. 100 g.", "Treats", 7500, "photo-1511381939415-e44015466834", 35],
];

const insert = db.prepare("INSERT INTO products (id, name, description, category, price_cents, image_url, stock) VALUES (?, ?, ?, ?, ?, ?, ?)");
inTransaction(db, () => {
  const count = db.prepare("SELECT COUNT(*) AS count FROM products").get().count;
  if (count === 0) {
    for (const [id, name, description, category, price, photo, stock] of products) {
      insert.run(id, name, description, category, price, `https://images.unsplash.com/${photo}?auto=format&fit=crop&w=720&q=82`, stock);
    }
  }
});

const selectProducts = db.prepare("SELECT id, name, description, category, price_cents AS priceCents, image_url AS imageUrl, stock FROM products WHERE active = 1 ORDER BY category, name");
const routes = [
  {
    method: "GET",
    pattern: /^\/products$/,
    handler: ({ query }) => {
      const category = query.get("category");
      const search = query.get("q")?.trim().toLowerCase();
      const items = selectProducts.all().filter((product) =>
        (!category || category === "All" || product.category === category) &&
        (!search || `${product.name} ${product.description} ${product.category}`.toLowerCase().includes(search))
      );
      return { items };
    },
  },
  {
    method: "GET",
    pattern: /^\/products\/(?<id>[a-z0-9-]+)$/,
    handler: ({ params }) => {
      const product = db.prepare("SELECT id, name, description, category, price_cents AS priceCents, image_url AS imageUrl, stock FROM products WHERE id = ? AND active = 1").get(params.id);
      if (!product) throw new HttpError(404, "Product not found");
      return product;
    },
  },
];

createService({ name: "catalog", port: Number(process.env.PORT || 8101), routes });
