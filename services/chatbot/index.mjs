import { createService, HttpError } from "../shared/server.mjs";
import { localChatReply } from "../shared/chat.mjs";

const port = Number(process.env.PORT || 8106);
const catalogUrl = process.env.CATALOG_URL || "http://localhost:8101";
const geminiModel = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const requestCounts = new Map();

async function loadProducts(authorization) {
  try {
    const response = await fetch(`${catalogUrl}/products`, {
      headers: { authorization },
      signal: AbortSignal.timeout(1200),
    });
    if (!response.ok) throw new Error(`Catalog returned ${response.status}`);
    return (await response.json()).items;
  } catch (error) {
    console.error(`[chatbot] catalog lookup failed: ${error.message}`);
    return [];
  }
}

function checkRateLimit(userId) {
  const now = Date.now();
  const current = requestCounts.get(userId);
  if (!current || now - current.startedAt >= 60_000) {
    requestCounts.set(userId, { startedAt: now, count: 1 });
    return;
  }
  current.count += 1;
  if (current.count > 20) throw new HttpError(429, "Chat limit reached. Please try again in a minute.");
}

async function askGemini(messages, products) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const catalogue = products.map(({ name, category, priceCents, stock }) => ({
    name,
    category,
    price: new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(priceCents / 100),
    available: stock > 0,
  }));
  const url = new URL(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`);
  url.searchParams.set("key", apiKey);

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        system_instruction: {
          parts: [{
            text: `You are SwiftCart's friendly grocery shopping assistant. Help shoppers discover products and plan simple meals using this current catalogue: ${JSON.stringify(catalogue)}. Only claim prices and availability shown here. Do not claim to add items to a cart, place orders, change addresses, or process payments. Never ask for passwords, payment card details, or other sensitive information. Keep responses concise, warm, and useful.`,
          }],
        },
        contents: messages.map(({ role, text }) => ({ role, parts: [{ text }] })),
        generationConfig: { maxOutputTokens: 300, temperature: 0.6 },
      }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw new HttpError(504, "The shopping assistant took too long to respond. Please try again.");
    }
    console.error(`[chatbot] Gemini request failed: ${error.message}`);
    throw new HttpError(503, "The shopping assistant is temporarily unavailable.");
  }

  if (!response.ok) {
    const status = response.status;
    if (status === 429 || status >= 500) throw new HttpError(503, "The shopping assistant is temporarily busy. Please try again shortly.");
    console.error(`[chatbot] Gemini rejected the request with status ${status}`);
    throw new HttpError(502, "The shopping assistant could not complete that request.");
  }

  const data = await response.json();
  const answer = data.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!answer) throw new HttpError(502, "The shopping assistant returned an empty response. Please try again.");
  return answer;
}

const routes = [{
  method: "POST",
  pattern: /^\/messages$/,
  handler: async ({ identity, body, headers }) => {
    checkRateLimit(identity.userId);
    if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 12) {
      throw new HttpError(400, "Send between 1 and 12 chat messages.");
    }
    const messages = body.messages;
    if (messages.some((message) =>
      !message || !["user", "model"].includes(message.role) || typeof message.text !== "string" ||
      message.text.trim().length === 0 || message.text.length > 1000
    )) {
      throw new HttpError(400, "Each chat message must have a valid role and contain 1 to 1000 characters.");
    }
    if (messages.at(-1).role !== "user") throw new HttpError(400, "The latest chat message must be from the shopper.");

    const products = await loadProducts(headers.authorization);
    let answer;
    if (process.env.GEMINI_API_KEY) {
      try {
        answer = await askGemini(messages, products);
      } catch (error) {
        console.error(`[chatbot] using local assistant after Gemini failure: ${error.message}`);
      }
    }
    return {
      reply: answer ?? localChatReply(messages.at(-1).text, products),
      mode: answer ? "gemini" : "local",
    };
  },
}];

createService({ name: "chatbot", port, routes });
