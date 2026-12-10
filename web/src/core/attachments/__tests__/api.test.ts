import { describe, expect, test } from "bun:test";
import { ATTACHMENT_ACCEPT, formatBytes } from "@personal-os/shared/attachments";

describe("allegati nel client", () => {
  test("le taglie si leggono in italiano", () => {
    expect(formatBytes(990)).toBe("990 B");
    expect(formatBytes(12 * 1024)).toBe("12 KB");
    expect(formatBytes(3.4 * 1024 * 1024)).toBe("3,4 MB");
    expect(formatBytes(Number.NaN)).toBe("—");
    expect(formatBytes(-1)).toBe("—");
  });

  test("l'attributo accept elenca gli stessi tipi che il server accetta", () => {
    const types = ATTACHMENT_ACCEPT.split(",");
    expect(types.includes("image/png")).toBe(true);
    expect(types.includes("application/pdf")).toBe(true);
    expect(types.includes("text/csv")).toBe(true);
    expect(types.every((t) => t.includes("/"))).toBe(true);
  });
});
