import { createHmac, timingSafeEqual } from "node:crypto";

export const AI_DOCUMENT = "ai-competency-1";
const EVENT_PATH = "/internal/realtime/ai-competency/events";
const MAX_BODY_BYTES = 16_384;

export function verifyAiTicket(token, secret, now = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string" || token.length > 1024) throw new Error("Invalid AI ticket");
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) throw new Error("Invalid AI ticket");
  const expected = createHmac("sha256", secret).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error("Invalid AI ticket");
  }
  const [channel, access, expiry, extraClaim] = Buffer.from(payload, "base64url").toString("utf8").split(":");
  if (channel !== "ai-competency" || access !== "read" || extraClaim !== undefined ||
      !/^\d+$/.test(expiry ?? "") || !Number.isSafeInteger(Number(expiry)) || Number(expiry) <= now) {
    throw new Error("Expired or invalid AI ticket");
  }
  return { channel, access };
}

export function validateAiEvent(event) {
  if (!event || event.version !== 1 || event.channel !== "ai-competency") return false;
  const chat = event.type === "chat.message.created";
  if (!chat && event.type !== "game.clear.created") return false;
  const data = event.data;
  if (!data || !Number.isSafeInteger(data.id) || data.id <= 0 ||
      event.eventId !== `${chat ? "chat-message" : "game-clear"}:${data.id}` ||
      !validTime(event.occurredAt) || typeof data.actorKey !== "string" ||
      typeof data.displayName !== "string" || !data.displayName.length || data.displayName.length > 100 ||
      !Number.isInteger(data.avatarNumber) || data.avatarNumber < 1 || data.avatarNumber > 50) return false;
  const allowed = chat
    ? ["id", "clientMessageId", "actorKey", "displayName", "avatarNumber", "content", "createdAt"]
    : ["id", "actorKey", "displayName", "avatarNumber", "gameSlug", "gameTitle", "mode", "completedAt"];
  if (Object.keys(data).some((key) => !allowed.includes(key))) return false;
  return chat
    ? typeof data.clientMessageId === "string" && typeof data.content === "string" &&
      data.content.trim().length > 0 && [...data.content].length <= 300 && validTime(data.createdAt)
    : typeof data.gameSlug === "string" && typeof data.gameTitle === "string" &&
      ["practice", "real"].includes(data.mode) && validTime(data.completedAt);
}

function validTime(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

// The endpoint is reachable through the public ALB; authenticate every call before reading its body.
export async function handleAiBroadcast(request, response, secret, broadcast) {
  if (request.url !== EVENT_PATH) return false;
  if (request.method !== "POST") {
    response.writeHead(405, { Allow: "POST" }).end();
    return true;
  }
  const supplied = request.headers["x-collaboration-secret"];
  const expected = Buffer.from(secret);
  const actual = Buffer.from(typeof supplied === "string" ? supplied : "");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    response.writeHead(403).end();
    return true;
  }
  if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
    response.writeHead(415).end();
    return true;
  }
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        response.writeHead(413).end();
        return true;
      }
      chunks.push(chunk);
    }
    const event = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!validateAiEvent(event)) {
      response.writeHead(400).end();
      return true;
    }
    broadcast(JSON.stringify(event));
    response.writeHead(204).end();
  } catch {
    if (!response.headersSent) response.writeHead(400).end();
    console.warn("AI community broadcast request failed");
  }
  return true;
}
