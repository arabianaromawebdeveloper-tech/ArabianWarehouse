import { describe, expect, it } from "vitest";
import {
  formatReferenceId,
  resolvePortalReferencePrefix,
} from "../server/services/referenceId.js";

describe("Reference ID prefix resolution and formatting", () => {
  it("maps Amazon, Myntra, Flipkart, and other portals to stable prefixes", () => {
    expect(resolvePortalReferencePrefix("AMAZON", "Amazon", 1)).toBe("AMZ");
    expect(resolvePortalReferencePrefix("PORTAL_2", "Myntra", 2)).toBe("MYN");
    expect(resolvePortalReferencePrefix("FLIPKART", "Flipkart", 3)).toBe("FLP");
    expect(resolvePortalReferencePrefix("PORTAL_2", "Portal 2", 2)).toBe("PT2");
    expect(resolvePortalReferencePrefix("PORTAL_3", "Portal 3", 3)).toBe("PT3");
    expect(resolvePortalReferencePrefix("PORTAL_4", "Portal 4", 4)).toBe("PT4");
    expect(resolvePortalReferencePrefix("PORTAL_5", "Portal 5", 5)).toBe("PT5");
    expect(resolvePortalReferencePrefix("MEESHO", "Meesho Marketplace", 4)).toBe("MSO");
    expect(resolvePortalReferencePrefix("PORTAL_4", "Zepto", 4)).toBe("PT4");
    expect(resolvePortalReferencePrefix("ZEPTO", "Zepto", 4)).toBe("ZEP");
  });

  it("formats AMZ20261205UNIQUE001 and zero-pads sequences properly", () => {
    expect(formatReferenceId("amz", "2026-12-05", 1)).toBe("AMZ20261205UNIQUE001");
    expect(formatReferenceId("MYN", "2026-12-05", 12)).toBe("MYN20261205UNIQUE012");
    expect(formatReferenceId("FLP", "2026-12-05", 1042)).toBe("FLP20261205UNIQUE1042");
  });

  it("rejects malformed prefix, date, or sequence inputs", () => {
    expect(() => formatReferenceId("---", "2026-12-05", 1)).toThrow();
    expect(() => formatReferenceId("AMZ", "20261205", 1)).toThrow();
    expect(() => formatReferenceId("AMZ", "2026-12-05", 0)).toThrow();
  });
});
