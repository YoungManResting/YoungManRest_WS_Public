import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import { parseResourceName, resourceName, verifyToken } from "../src/auth.js";

const secret = "test-collaboration-secret";

test("verifies the resource and access bound to a collaboration token", () => {
  const token = sign("7:11:source:23:read:200");

  assert.deepEqual(verifyToken(token, secret, 100), {
    userId: 7,
    studyGroupId: 11,
    resourceType: "source",
    resourceId: 23,
    access: "read",
  });
});

test("rejects expired and malformed collaboration claims", () => {
  assert.throws(() => verifyToken(sign("7:11:source:23:read:99"), secret, 100));
  assert.throws(() => verifyToken(sign("7:11:source:23:admin:200"), secret, 100));
  assert.throws(() => verifyToken(sign("7:11:unknown:23:read:200"), secret, 100));
  assert.throws(() => verifyToken(sign("0:11:source:23:read:200"), secret, 100));
  assert.throws(() => verifyToken(`${sign("7:11:source:23:read:200")}x`, secret, 100));
});

test("parses only supported canonical resource names", () => {
  const source = parseResourceName("source-23");

  assert.deepEqual(source, { resourceType: "source", resourceId: 23 });
  assert.equal(resourceName(source), "source-23");
  assert.throws(() => parseResourceName("other-23"));
  assert.throws(() => parseResourceName("source-0"));
});

test("supports the isolated source-code comment room", () => {
  const claims = verifyToken(sign("7:11:source-comment:23:write:200"), secret, 100);

  assert.equal(resourceName(claims), "source-comment-23");
  assert.deepEqual(parseResourceName("source-comment-23"), {
    resourceType: "source-comment",
    resourceId: 23,
  });
});

function sign(claims) {
  const payload = Buffer.from(claims).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}
