import test from "node:test";
import assert from "node:assert/strict";
import { signToken, verifyToken } from "./auth.mjs";

test("signed tokens carry the expected user identity", () => {
  process.env.AUTH_SECRET = "unit-test-secret";
  const token = signToken("shopper-123");
  assert.deepEqual(verifyToken(token), { userId: "shopper-123" });
});

test("invalid, malformed, and tampered tokens are rejected", () => {
  process.env.AUTH_SECRET = "unit-test-secret";
  const token = signToken("shopper-123");
  const [header, payload, signature] = token.split(".");
  const tampered = `${header}.${payload}.${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;
  assert.equal(verifyToken("not-a-token"), null);
  assert.equal(verifyToken(tampered), null);
  assert.equal(verifyToken(""), null);
});

test("token verification requires the configured signing secret", () => {
  const secret = process.env.AUTH_SECRET;
  delete process.env.AUTH_SECRET;
  try {
    assert.throws(() => verifyToken("header.payload.signature"), /AUTH_SECRET must be configured/);
  } finally {
    if (secret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = secret;
  }
});
