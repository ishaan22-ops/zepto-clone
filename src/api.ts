export type Product = {
  id: string;
  name: string;
  description: string;
  category: string;
  priceCents: number;
  imageUrl: string;
  stock: number;
};

export type CartItem = { productId: string; quantity: number };
export type OrderItem = { productId: string; name: string; quantity: number; unitPriceCents: number };
export type Order = {
  id: string;
  items: OrderItem[];
  address: string;
  totalCents: number;
  status: "PAYMENT_PENDING" | "CONFIRMED" | "PAYMENT_FAILED";
  createdAt: string;
};
export type Notification = { id: string; orderId: string; type: string; message: string; createdAt: string };
export type ChatMessage = { role: "user" | "model"; text: string };

const TOKEN_KEY = "swiftcart-demo-token";
const API_ROOT = "/api/v1";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const response = await fetch(`${API_ROOT}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    if (response.status === 401) localStorage.removeItem(TOKEN_KEY);
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export async function ensureSession() {
  if (localStorage.getItem(TOKEN_KEY)) return;
  const result = await request<{ accessToken: string }>("/auth/demo", { method: "POST" });
  localStorage.setItem(TOKEN_KEY, result.accessToken);
}

export const api = {
  products: () => request<{ items: Product[] }>("/catalog/products"),
  cart: () => request<{ items: CartItem[] }>("/cart"),
  addToCart: (productId: string, quantity = 1) =>
    request("/cart/items", { method: "POST", body: JSON.stringify({ productId, quantity }) }),
  removeFromCart: (productId: string) =>
    request(`/cart/items/${encodeURIComponent(productId)}`, { method: "DELETE" }),
  clearCart: () => request("/cart", { method: "DELETE" }),
  orders: () => request<{ items: Order[] }>("/orders"),
  placeOrder: (address: string, paymentMethod: "card" | "demo_decline", idempotencyKey: string) =>
    request<Order>("/orders", {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify({ address, paymentMethod }),
    }),
  notifications: () => request<{ items: Notification[] }>("/notifications"),
  chat: (messages: ChatMessage[]) =>
    request<{ reply: string; mode: "local" | "gemini" }>("/chat/messages", {
      method: "POST",
      body: JSON.stringify({ messages }),
    }),
};

export function formatPrice(cents: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(cents / 100);
}
