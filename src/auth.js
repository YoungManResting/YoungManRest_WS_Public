import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyToken(token, secret, now = Math.floor(Date.now() / 1000)) {
  const [payload, providedSignature, extra] = token.split(".");
  if (!payload || !providedSignature || extra) throw new Error("Invalid token");

  const expectedSignature = createHmac("sha256", secret).update(payload).digest();
  const actualSignature = Buffer.from(providedSignature, "base64url");
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature)
  ) {
    throw new Error("Invalid token");
  }

  const decoded = Buffer.from(payload, "base64url").toString("utf8");
  const [rawUserId, rawStudyGroupId, resourceType, rawResourceId, access, rawExpiresAt, extraClaim] =
    decoded.split(":");
  const userId = Number(rawUserId);
  const studyGroupId = Number(rawStudyGroupId);
  const resourceId = Number(rawResourceId);
  const expiresAt = Number(rawExpiresAt);

  if (
    extraClaim !== undefined ||
    ![userId, studyGroupId, resourceId, expiresAt].every(Number.isSafeInteger) ||
    userId <= 0 ||
    studyGroupId <= 0 ||
    resourceId <= 0 ||
    !["document", "source", "source-comment"].includes(resourceType) ||
    !["read", "write"].includes(access) ||
    expiresAt < now
  ) {
    throw new Error("Expired or invalid token");
  }

  return { userId, studyGroupId, resourceType, resourceId, access };
}

export function parseResourceName(documentName) {
  const match = /^(document|source|source-comment)-(\d+)$/.exec(documentName);
  const resourceId = match ? Number(match[2]) : Number.NaN;
  if (!Number.isSafeInteger(resourceId) || resourceId <= 0) {
    throw new Error("Invalid document name");
  }

  return { resourceType: match[1], resourceId };
}

export function resourceName({ resourceType, resourceId }) {
  return `${resourceType}-${resourceId}`;
}
