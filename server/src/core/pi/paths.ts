import path from "node:path";

export class InvalidPathSegmentError extends Error {
  readonly code = "INVALID_PATH" as const;

  constructor(message: string) {
    super(message);
    this.name = "InvalidPathSegmentError";
  }
}

/**
 * Resolve `process.env.DATA_DIR` or default `<repo>/server/data` without
 * eagerly importing `core/env.ts` (which exits the process if unrelated secrets
 * are absent in unit tests).
 */
export function getDataDir(override?: string): string {
  const raw = override?.trim() || process.env.DATA_DIR?.trim();
  if (raw) {
    return path.resolve(raw);
  }
  return path.resolve(import.meta.dir, "..", "..", "..", "data");
}

function validateSegment(segment: string): void {
  if (typeof segment !== "string" || segment.length === 0) {
    throw new InvalidPathSegmentError("Segmento path vuoto non consentito");
  }
  if (segment === "." || segment === ".." || segment.includes("..")) {
    throw new InvalidPathSegmentError(
      `Segmento path non valido ("${segment}"): '..' o '.' non consentito`,
    );
  }
  if (
    segment.includes("/") ||
    segment.includes("\\") ||
    segment.includes("\0") ||
    path.isAbsolute(segment) ||
    /^[a-zA-Z]:/.test(segment)
  ) {
    throw new InvalidPathSegmentError(
      `Segmento path non valido ("${segment}"): separatori o path assoluti non consentiti`,
    );
  }
}

/**
 * Safely resolve `segments` strictly inside `root`, rejecting `..`, path
 * separators inside segments, and any resolved path escaping `root`.
 */
export function safeResolveUnder(root: string, ...segments: string[]): string {
  if (typeof root !== "string" || root.trim().length === 0) {
    throw new InvalidPathSegmentError("Root path mancante o vuoto");
  }
  if (segments.length === 0) {
    throw new InvalidPathSegmentError("Almeno un segmento richiesto");
  }

  for (const segment of segments) {
    validateSegment(segment);
  }

  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, ...segments);
  const prefix = resolvedRoot.endsWith(path.sep)
    ? resolvedRoot
    : resolvedRoot + path.sep;

  if (!resolved.startsWith(prefix)) {
    throw new InvalidPathSegmentError(
      `Path "${resolved}" esce dalla root "${resolvedRoot}"`,
    );
  }

  return resolved;
}

export function sessionsRootDir(dataDir?: string): string {
  return safeResolveUnder(getDataDir(dataDir), "sessions");
}

/**
 * Compute the isolated per-chat Pi session directory:
 * `<DATA_DIR>/sessions/<userId>/<appId>/<agentId>/<chatId>`.
 */
export function sessionsDirFor(
  userId: string,
  appId: string,
  agentId: string,
  chatId: string,
  dataDir?: string,
): string {
  return safeResolveUnder(
    sessionsRootDir(dataDir),
    userId,
    appId,
    agentId,
    chatId,
  );
}

/**
 * Compute a validated relative POSIX path for DB metadata (`piSessionPath`).
 */
export function buildPiSessionPath(
  userId: string,
  appId: string,
  agentId: string,
  chatId: string,
): string {
  safeResolveUnder(sessionsRootDir(), userId, appId, agentId, chatId);
  return `${userId}/${appId}/${agentId}/${chatId}`;
}

export function sandboxDirFor(dataDir?: string): string {
  return safeResolveUnder(getDataDir(dataDir), "sandbox");
}

export function agentDirFor(dataDir?: string): string {
  return safeResolveUnder(getDataDir(dataDir), "pi-home");
}
