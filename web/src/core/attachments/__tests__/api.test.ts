import { describe, expect, test } from "bun:test";
import {
  ATTACHMENT_ACCEPT,
  formatBytes,
  isAllowedAttachment,
  resolveAttachmentMime,
} from "@fuegolab/shared/attachments";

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
    // Anche le estensioni: su Windows il MIME di un CSV o di un .xlsx è spesso sbagliato
    // o generico, e il selettore di file deve mostrarli lo stesso.
    expect(types.includes(".csv")).toBe(true);
    expect(types.includes(".xlsx")).toBe(true);
    expect(types.includes(".pdf")).toBe(true);
    expect(types.every((t) => t.includes("/") || t.startsWith("."))).toBe(true);
  });

  test("MIME canonico dall'estensione: CSV di Excel, xlsx generico, jpg non standard", () => {
    expect(resolveAttachmentMime("itinerario.csv", "application/vnd.ms-excel")).toBe(
      "text/csv",
    );
    expect(resolveAttachmentMime("foglio.xlsx", "application/octet-stream")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(resolveAttachmentMime("foto.jpg", "image/jpg")).toBe("image/jpeg");
    expect(isAllowedAttachment("itinerario.csv", "application/vnd.ms-excel")).toBe(true);
    expect(isAllowedAttachment("strano.xyz", "application/octet-stream")).toBe(false);
  });
});
