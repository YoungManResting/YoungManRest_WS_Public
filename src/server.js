import { Server } from "@hocuspocus/server";
import { Doc, encodeStateAsUpdate } from "yjs";

import { parseResourceName, resourceName, verifyToken } from "./auth.js";
import { markdownToYDoc, yDocToMarkdown } from "./markdown.js";
import { AI_DOCUMENT, verifyAiTicket, handleAiBroadcast } from "./ai-community.js";

const port = Number(process.env.PORT ?? 1234);
const backendOrigin = required("BACKEND_ORIGIN").replace(/\/$/, "");
const tokenSecret = required("COLLABORATION_TOKEN_SECRET");
const internalSecret = required("COLLABORATION_INTERNAL_SECRET");
const documentNames = new Map();

const server = new Server({
  port,
  debounce: 2_000,
  maxDebounce: 10_000,

  async onRequest({ request, response, instance }) {
    const handled = await handleAiBroadcast(request, response, internalSecret, (payload) => {
      instance.documents.get(AI_DOCUMENT)?.broadcastStateless(payload);
    });
    if (handled) throw null; // Hocuspocus hook contract: skip its default HTTP response.
    if (request.url?.startsWith("/internal/")) {
      response.writeHead(404).end();
      throw null;
    }
  },

  async beforeHandleAwareness({ documentName, states }) {
    if (documentName === AI_DOCUMENT) states.clear();
  },

  async onAuthenticate({ connectionConfig, documentName, token }) {
    if (documentName === AI_DOCUMENT) {
      const claims = verifyAiTicket(token, tokenSecret);
      connectionConfig.readOnly = true;
      return claims;
    }
    const claims = verifyToken(token, tokenSecret);

    if (documentName !== resourceName(claims)) {
      throw new Error("Document access denied");
    }

    connectionConfig.readOnly = claims.access === "read";
    return claims;
  },

  async onLoadDocument({ documentName }) {
    if (documentName === AI_DOCUMENT) return new Doc();
    const resource = parseResourceName(documentName);
    if (resource.resourceType === "source-comment") {
      return new Doc();
    }
    const response = await backendRequest(resourcePath(resource));
    const snapshot = await response.json();
    documentNames.set(documentName, snapshot.name);

    if (snapshot.state) {
      return Uint8Array.from(Buffer.from(snapshot.state, "base64"));
    }

    const document = createInitialDocument(resource, snapshot);
    await storeDocument(resource, document, snapshot.name);
    return document;
  },

  async onStoreDocument({ document, documentName }) {
    if (documentName === AI_DOCUMENT) return;
    const resource = parseResourceName(documentName);
    if (resource.resourceType === "source-comment") {
      return;
    }
    const name = documentNames.get(documentName) ?? await loadDocumentName(resource);
    const result = await storeDocument(resource, document, name);
    if (result.sourceCodesChanged) {
      document.broadcastStateless(JSON.stringify({ type: "source-codes-synced" }));
    }
  },

  async afterUnloadDocument({ documentName }) {
    documentNames.delete(documentName);
  },

  async onStateless({ connection, document, documentName, payload }) {
    if (documentName === AI_DOCUMENT) return;
    const resource = parseResourceName(documentName);
    if (resource.resourceType !== "source-comment") {
      return;
    }

    const event = parseCommentEvent(payload);
    const claims = connection.context;
    if (!claims || claims.resourceType !== "source-comment") {
      throw new Error("Comment event access denied");
    }

    const response = await backendRequest(
      `/api/internal/collaboration/source-codes/${resource.resourceId}/comments/${event.commentId}`,
      { headers: { "X-Collaboration-User-Id": String(claims.userId) } },
    );
    const comment = await response.json();
    document.broadcastStateless(JSON.stringify({ type: "comment-created", comment }));
  },
});

await server.listen();

function createInitialDocument(resource, { name, content }) {
  if (resource.resourceType === "document" && name === "README.md") {
    return markdownToYDoc(content);
  }

  const document = new Doc();
  document.getText("content").insert(0, content);
  return document;
}

async function loadDocumentName(resource) {
  const response = await backendRequest(resourcePath(resource));
  const { name } = await response.json();
  return name;
}

async function storeDocument(resource, document, name) {
  const state = Buffer.from(encodeStateAsUpdate(document)).toString("base64");
  const content = resource.resourceType === "document" && name === "README.md"
    ? yDocToMarkdown(document)
    : document.getText("content").toString();

  const response = await backendRequest(resourcePath(resource), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state, content }),
  });
  return resource.resourceType === "document" ? response.json() : {};
}

function resourcePath({ resourceType, resourceId }) {
  return resourceType === "document"
    ? `/api/internal/collaboration/documents/${resourceId}`
    : `/api/internal/collaboration/source-codes/${resourceId}`;
}

function parseCommentEvent(payload) {
  let event;
  try {
    event = JSON.parse(payload);
  } catch {
    throw new Error("Invalid comment event");
  }

  if (
    !event ||
    event.type !== "comment-created" ||
    !Number.isSafeInteger(event.commentId) ||
    event.commentId <= 0
  ) {
    throw new Error("Invalid comment event");
  }

  return event;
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
