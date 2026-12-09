import path from "node:path";
import { describe, expect, test } from "bun:test";
import {
  InvalidPathSegmentError,
  safeResolveUnder,
  sessionsDirFor,
  sessionsRootDir,
} from "../paths";

describe("paths", () => {
  test("safeResolveUnder risolve correttamente path validi sotto la root", () => {
    const root = path.resolve("/tmp/data/sessions");
    const resolved = safeResolveUnder(root, "user-1", "books", "librarian", "chat-1");
    expect(resolved).toBe(
      path.join(root, "user-1", "books", "librarian", "chat-1"),
    );
    expect(resolved.startsWith(root + path.sep)).toBe(true);
  });

  test("safeResolveUnder rifiuta '..', '.', separatori '/' e '\\', segmenti vuoti e drive prefix", () => {
    const root = path.resolve("/tmp/data/sessions");
    const badSegments = [
      "..",
      ".",
      "user/../other",
      "a/b",
      "a\\b",
      "",
      "foo\0bar",
      "C:evil",
      "/abs",
    ];

    for (const seg of badSegments) {
      expect(() => safeResolveUnder(root, seg)).toThrow(InvalidPathSegmentError);
    }
    expect(() => safeResolveUnder(root)).toThrow(InvalidPathSegmentError);
  });

  test("sessionsDirFor rifiuta '..' e 'a/b' come userId", () => {
    const dataDir = path.resolve("/tmp/pos-test-data");
    expect(() =>
      sessionsDirFor("..", "books", "librarian", "chat-1", dataDir),
    ).toThrow(InvalidPathSegmentError);
    expect(() =>
      sessionsDirFor("a/b", "books", "librarian", "chat-1", dataDir),
    ).toThrow(InvalidPathSegmentError);
    expect(() =>
      sessionsDirFor("user1", "books", "librarian", "../escape", dataDir),
    ).toThrow(InvalidPathSegmentError);
  });

  test("sessionsDirFor costruisce <dataDir>/sessions/<userId>/<appId>/<agentId>/<chatId>", () => {
    const dataDir = path.resolve("/tmp/pos-test-data");
    const dir = sessionsDirFor("u1", "books", "librarian", "c1", dataDir);
    expect(dir).toBe(
      path.join(sessionsRootDir(dataDir), "u1", "books", "librarian", "c1"),
    );
  });
});
