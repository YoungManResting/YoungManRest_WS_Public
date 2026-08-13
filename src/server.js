import { createHmac, timingSafeEqual } from "node:crypto";

import { Server } from "@hocuspocus/server";
import { Doc, encodeStateAsUpdate } from "yjs";

import { markdownToYDoc, yDocToMarkdown } from "./markdown.js";

const port = Number(process.env.PORT ?? 1234);
const backendOrigin = required("BACKEND_ORIGIN").replace(/\/$/, "");
const tokenSecret = required("COLLABORATION_TOKEN_SECRET");
const internalSecret = required("COLLABORATION_INTERNAL_SECRET");
const documentNames = new Map();

const server = new Server({
  port,
  debounce: 2_000,
  maxDebounce: 10_000,

  async onAuthenticate({ documentName, token }) {
    const claims = verifyToken(token);

    if (documentName !== `document-${claims.documentId}`) {
      throw new Error("Document access denied");
    }

    return claims;
  },

  async onLoadDocument({ documentName }) {
    const documentId = parseDocumentId(documentName);
    const response = await backendRequest(`/api/internal/collaboration/documents/${documentId}`);
    const snapshot = await response.json();
    documentNames.set(documentName, snapshot.name);

    if (snapshot.state) {
      return Uint8Array.from(Buffer.from(snapshot.state, "base64"));
    }

    const document = createInitialDocument(snapshot);
    await storeDocument(documentId, document, snapshot.name);
    return document;
  },

  async onStoreDocument({ document, documentName }) {
    const documentId = parseDocumentId(documentName);
    const name = documentNames.get(documentName) ?? await loadDocumentName(documentId);
    await storeDocument(documentId, document, name);
  },
});

await server.listen();

function createInitialDocument({ name, content }) {
  if (name === "README.md") return markdownToYDoc(content);

  const document = new Doc();
  document.getText("content").insert(0, content);
  return document;
}

async function loadDocumentName(documentId) {
  const response = await backendRequest(`/api/internal/collaboration/documents/${documentId}`);
  const { name } = await response.json();
  return name;
}

async function storeDocument(documentId, document, name) {
  const state = Buffer.from(encodeStateAsUpdate(document)).toString("base64");
  const content = name === "README.md"
    ? yDocToMarkdown(document)
    : document.getText("content").toString();

  await backendRequest(`/api/internal/collaboration/documents/${documentId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state, content }),
  });
}

function verifyToken(token) {
  const [payload, providedSignature, extra] = token.split(".");
  if (!payload || !providedSignature || extra) throw new Error("Invalid token");

  const expectedSignature = createHmac("sha256", tokenSecret).update(payload).digest();
  const actualSignature = Buffer.from(providedSignature, "base64url");
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature)
  ) {
    throw new Error("Invalid token");
  }

  const [userId, studyGroupId, documentId, expiresAt, extraClaim] = Buffer.from(
    payload,
    "base64url",
  )
    .toString("utf8")
    .split(":")
    .map(Number);

  if (
    extraClaim !== undefined ||
    ![userId, studyGroupId, documentId, expiresAt].every(Number.isSafeInteger) ||
    expiresAt < Math.floor(Date.now() / 1000)
  ) {
    throw new Error("Expired or invalid token");
  }

  return { userId, studyGroupId, documentId };
}

function parseDocumentId(documentName) {
  const match = /^document-(\d+)$/.exec(documentName);
  const documentId = match ? Number(match[1]) : Number.NaN;
  if (!Number.isSafeInteger(documentId)) throw new Error("Invalid document name");
  return documentId;
}

async function backendRequest(path, init = {}) {
  const response = await fetch(`${backendOrigin}${path}`, {
    ...init,
    headers: {
      ...init.headers,
      "X-Collaboration-Secret": internalSecret,
    },
  });

  if (!response.ok) {
    throw new Error(`Backend request failed: ${response.status}`);
  }

  return response;
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}
