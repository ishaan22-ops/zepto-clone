import { createHmac, timingSafeEqual } from "node:crypto";

const secret = () => {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET must be configured");
  return value;
};

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function signToken(userId) {
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({ sub: userId, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 });
  const content = `${header}.${payload}`;
  const signature = createHmac("sha256", secret()).update(content).digest("base64url");
  return `${content}.${signature}`;
}

export function verifyToken(token) {
  const parts = token?.split(".");
  if (!parts || parts.length !== 3) return null;
  const content = `${parts[0]}.${parts[1]}`;
  const expected = createHmac("sha256", secret()).update(content).digest();
  let actual;
  try {
    actual = Buffer.from(parts[2], "base64url");
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (header.alg !== "HS256" || typeof payload.sub !== "string" || payload.exp <= Date.now() / 1000) return null;
    return { userId: payload.sub };
  } catch {
    return null;
  }
}
