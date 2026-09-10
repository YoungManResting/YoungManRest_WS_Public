import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { verifyAiTicket, validateAiEvent, handleAiBroadcast } from "../src/ai-community.js";

const secret = "test-secret";
function sign(claims) {
  const payload = Buffer.from(claims).toString("base64url");
  return payload + "." + createHmac("sha256", secret).update(payload).digest("base64url");
}
const event = {
  version: 1, channel: "ai-competency", type: "chat.message.created",
  eventId: "chat-message:1", occurredAt: "2026-09-11T00:00:00Z",
  data: { id: 1, clientMessageId: "test-id", actorKey: "public-key",
    displayName: "쉬었음청년1", avatarNumber: 1, content: "안녕하세요", createdAt: "2026-09-11T00:00:00Z" },
};

test("AI tickets reject study claims, write permission, tampering, and expired credentials", () => {
  assert.deepEqual(verifyAiTicket(sign("ai-competency:read:200"), secret, 100),
    { channel: "ai-competency", access: "read" });
  for (const claims of ["7:11:source:23:read:200", "ai-competency:write:200",
    "ai-competency:read:100", "ai-competency:read:200:extra"]) {
    assert.throws(() => verifyAiTicket(sign(claims), secret, 100));
  }
  assert.throws(() => verifyAiTicket(sign("ai-competency:read:200") + "x", secret, 100));
});

test("events reject unknown types and accidental private data", () => {
  assert.equal(validateAiEvent(event), true);
  assert.equal(validateAiEvent({ ...event, version: 2 }), false);
  assert.equal(validateAiEvent({ ...event, data: { ...event.data, userId: 1 } }), false);
  assert.equal(validateAiEvent({ ...event, data: { ...event.data, detail: {} } }), false);
});

test("internal HTTP endpoint authenticates, validates and broadcasts once", async (t) => {
  const received = [];
  const server = createServer(async (req, res) => {
    if (!await handleAiBroadcast(req, res, secret, (payload) => received.push(JSON.parse(payload)))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/internal/realtime/ai-competency/events`;
  const headers = { "Content-Type": "application/json", "X-Collaboration-Secret": secret };
  assert.equal((await fetch(url, { method: "POST", headers, body: JSON.stringify(event) })).status, 204);
  assert.deepEqual(received, [event]);
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(url + "/bad", { method: "POST" })).status, 404);
  assert.equal((await fetch(url, { method: "POST", body: "{}" })).status, 403);
  assert.equal((await fetch(url, { method: "POST", headers, body: "{}" })).status, 400);
  assert.equal((await fetch(url, { method: "POST", headers, body: "x".repeat(20_000) })).status, 413);
  assert.equal(received.length, 1);
});
