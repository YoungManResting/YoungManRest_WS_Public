import { Server } from "@hocuspocus/server";
import { Doc, encodeStateAsUpdate } from "yjs";

import { parseResourceName, resourceName, verifyToken } from "./auth.js";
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

  async onAuthenticate({ connectionConfig, documentName, token }) {
    const claims = verifyToken(token, tokenSecret);

    if (documentName !== resourceName(claims)) {
      throw new Error("Document access denied");
    }

    connectionConfig.readOnly = claims.access === "read";
    return claims;
  },

  async onLoadDocument({ documentName }) {
    const resource = parseResourceName(documentName);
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
    const resource = parseResourceName(documentName);
    const name = documentNames.get(documentName) ?? await loadDocumentName(resource);
    await storeDocument(resource, document, name);
  },

  async afterUnloadDocument({ documentName }) {
    documentNames.delete(documentName);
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

  await backendRequest(resourcePath(resource), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state, content }),
  });
}

function resourcePath({ resourceType, resourceId }) {
  return resourceType === "document"
    ? `/api/internal/collaboration/documents/${resourceId}`
    : `/api/internal/collaboration/source-codes/${resourceId}`;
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
