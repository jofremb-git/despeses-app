import { describe, expect, it } from "vitest";
import { cookieOf, deviceName, setCookie } from "../src/worker/devices";

describe("dispositius", () => {
  it("llegeix la galeta de l'app entre d'altres", () => {
    const req = new Request("https://x/", { headers: { Cookie: "CF_Authorization=abc; __Host-despeses=tok_123; altra=1" } });
    expect(cookieOf(req)).toBe("tok_123");
    expect(cookieOf(new Request("https://x/"))).toBeNull();
  });
  it("la galeta és HttpOnly, Secure, SameSite=Lax i de llarga durada", () => {
    const c = setCookie("t");
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Secure");
    expect(c).toContain("SameSite=Lax");
    expect(c).toContain(`Max-Age=${400 * 86400}`);
  });
  it("posa nom al dispositiu", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
    const macChrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
    expect(deviceName(iphone, "standalone")).toBe("iPhone · app");
    expect(deviceName(iphone, "browser")).toBe("iPhone · Safari");
    expect(deviceName(macChrome)).toBe("Mac · Chrome");
  });
});
