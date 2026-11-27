import test from "node:test";
import assert from "node:assert/strict";
import { localChatReply } from "./chat.mjs";

const products = [
  { id: "whole-milk", name: "Farm Fresh Milk", category: "Dairy", description: "Creamy whole milk", priceCents: 6800, stock: 65 },
  { name: "Greek Yogurt", category: "Dairy", description: "Thick protein-rich plain yogurt", priceCents: 11500, stock: 38 },
  { id: "alphonso-mango", name: "Alphonso Mangoes", category: "Fruits", description: "Sweet mangoes", priceCents: 12900, stock: 45 },
  { id: "baby-spinach", name: "Baby Spinach", category: "Vegetables", description: "Fresh baby spinach", priceCents: 5900, stock: 50 },
  { id: "free-range-eggs", name: "Free-range Eggs", category: "Dairy", description: "A dozen eggs", priceCents: 14500, stock: 22 },
  { id: "sourdough", name: "Artisan Sourdough", category: "Bakery", description: "Fresh sourdough loaf", priceCents: 12000, stock: 18 },
  { id: "strawberries", name: "Fresh Strawberries", category: "Fruits", description: "Sweet berries", priceCents: 8500, stock: 28 },
  { id: "avocado", name: "Ripe Avocados", category: "Fruits", description: "Creamy avocados", priceCents: 9900, stock: 32 },
  { id: "cherry-tomatoes", name: "Cherry Tomatoes", category: "Vegetables", description: "Sweet tomatoes", priceCents: 4900, stock: 42 },
  { id: "dark-chocolate", name: "Dark Chocolate", category: "Treats", description: "70% cocoa", priceCents: 7500, stock: 35 },
];

test("local assistant suggests catalogue products with their prices", () => {
  const reply = localChatReply("Do you have milk?", products);
  assert.match(reply, /Farm Fresh Milk/);
  assert.match(reply, /₹68/);
});

test("local assistant provides helpful responses for common shopping questions", () => {
  assert.match(localChatReply("hello", products), /Hi!/);
  assert.match(localChatReply("How do I checkout?", products), /open My bag/);
  assert.match(localChatReply("Any breakfast ideas?", products), /Free-range eggs/);
  assert.match(localChatReply("What can I snack on?", products), /little treat/);
});

test("local assistant gives a complete, catalogue-aware recipe", () => {
  const reply = localChatReply("Give me a quick recipe with spinach", products);
  assert.match(reply, /Spinach & egg sourdough toast/);
  assert.match(reply, /Baby spinach \(₹59\)/);
  assert.match(reply, /Free-range eggs \(₹145\)/);
  assert.match(reply, /How to make it:/);
  assert.match(reply, /sourdough/);
});

test("local assistant matches recipe ideas to requested ingredients and meals", () => {
  assert.match(localChatReply("How do I make a mango drink?", products), /Creamy mango lassi/);
  assert.match(localChatReply("Any quick vegetarian dinner?", products), /Warm spinach & tomato toast/);
  assert.match(localChatReply("How do I make strawberry dessert?", products), /Chocolate-dipped strawberries/);
});
