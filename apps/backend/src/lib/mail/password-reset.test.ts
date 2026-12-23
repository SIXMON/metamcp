import { describe, expect, it } from "vitest";

import { languageOf, passwordResetMail } from "./password-reset";

const options = { to: "alice@example.com", appUrl: "https://mcp.example.com" };

describe("password reset mail", () => {
  it("keeps the token in the fragment of the link", () => {
    const { text } = passwordResetMail({
      ...options,
      language: "fr",
      token: "a/b",
    });
    expect(text).toContain(
      "https://mcp.example.com/fr/reset-password#token=a%2Fb\n",
    );
  });

  it("sends people without a password to the sign-in page", () => {
    const { text } = passwordResetMail({ ...options, language: "en" });
    expect(text).toContain("https://mcp.example.com/en/login\n");
    expect(text).not.toContain("reset-password");
  });

  it("speaks the language of the page, English by default", () => {
    expect(languageOf("/ko/reset-password")).toBe("ko");
    expect(languageOf("/xx/reset-password")).toBe("en");
    expect(languageOf("/constructor/x")).toBe("en");
    expect(languageOf(null)).toBe("en");
  });
});
