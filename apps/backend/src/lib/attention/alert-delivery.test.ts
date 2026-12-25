import type { AttentionItem } from "@repo/zod-types";
import { describe, expect, it } from "vitest";

import { webhookPayload } from "./alert-delivery";
import { alertAbout, alertKey, alertText } from "./alert-message";

const item = (change: Partial<AttentionItem> = {}): AttentionItem => ({
  kind: "server_error",
  subject: { uuid: "u1", name: "files" },
  organisation: false,
  since: null,
  ...change,
});

describe("alerts", () => {
  it("names the only problem in the subject, or counts them", () => {
    expect(alertAbout([item()], "en").subject).toBe(
      'MetaMCP: The MCP server "files" no longer works.',
    );
    const several = alertAbout(
      [item(), item({ kind: "tools_review", count: 3 })],
      "fr",
    );
    expect(several.subject).toBe("MetaMCP: 2 points à regarder");
    expect(alertText(several)).toContain("/fr/namespaces/u1");
  });

  it("tells a key that expires from one that did", () => {
    const expiry = (offset: number) =>
      item({
        kind: "api_key_expiry",
        expiresAt: new Date(Date.now() + offset).toISOString(),
      });
    const [soon, expired] = [expiry(86_400_000), expiry(-1000)];
    expect(alertAbout([soon], "en").subject).toContain("expires on");
    expect(alertAbout([expired], "en").subject).toContain("has expired");
    expect(alertKey(soon)).not.toBe(alertKey(expired));
  });

  it("writes to each chat service in its own format", () => {
    const alert = alertAbout(
      [item({ subject: { uuid: "u1", name: "<!channel> & co" } })],
      "en",
    );
    const slack = webhookPayload("https://hooks.slack.com/services/x", alert);
    expect(slack).toEqual({
      text: expect.stringContaining("&lt;!channel&gt; &amp; co"),
    });
    expect(
      webhookPayload("https://discord.com/api/webhooks/1/x", alert),
    ).toMatchObject({ allowed_mentions: { parse: [] } });
    expect(
      webhookPayload("https://prod-1.westeurope.logic.azure.com/x", alert),
    ).toMatchObject({
      type: "message",
      attachments: [{ content: { type: "AdaptiveCard" } }],
    });
    // Not Slack: a host that only looks like it
    expect(
      webhookPayload("https://hooks.slack.com.example.org/", alert),
    ).toMatchObject({
      source: "metamcp",
      alerts: [{ kind: "server_error", subject: { uuid: "u1" } }],
    });
  });
});
