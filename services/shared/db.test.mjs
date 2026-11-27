import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase, inTransaction } from "./db.mjs";

test("inTransaction commits writes on success", () => {
  const db = openDatabase(":memory:", "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
  try {
    inTransaction(db, () => db.prepare("INSERT INTO items (name) VALUES (?)").run("saved"));
    assert.equal(db.prepare("SELECT name FROM items WHERE id = 1").get().name, "saved");
  } finally {
    db.close();
  }
});

test("inTransaction rolls back writes on failure", () => {
  const db = openDatabase(":memory:", "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
  try {
    assert.throws(() => inTransaction(db, () => {
      db.prepare("INSERT INTO items (name) VALUES (?)").run("not saved");
      throw new Error("force rollback");
    }), /force rollback/);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM items").get().count, 0);
  } finally {
    db.close();
  }
});
