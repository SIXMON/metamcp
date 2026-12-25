import { sendMail } from "../mail/mailer";
import { guardedFetch } from "../net/egress-guard";
import { type Alert, alertText } from "./alert-message";

const WEBHOOK_TIMEOUT_MS = 15_000;
/** Discord refuses longer messages. */
const DISCORD_LENGTH = 2_000;

export async function mailAlert(to: string, alert: Alert): Promise<void> {
  await sendMail({
    to,
    // Names chosen by users: a line break would end the header
    subject: alert.subject.replace(/\s+/g, " "),
    text: `${alertText(alert)}\n\n--\n${alert.footer} ${alert.settingsUrl}\n`,
  });
}

const isHostOf = (host: string, ...domains: string[]) =>
  domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

/**
 * What to post to a webhook. Chat services each want their own format; the
 * others get the text along with what it is about.
 */
export function webhookPayload(url: string, alert: Alert): unknown {
  const { hostname } = new URL(url);
  const text = alertText(alert);

  if (isHostOf(hostname, "slack.com", "slack-gov.com")) {
    // Names are not formatting: "<!channel>" would notify everyone
    const escaped = text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    return { text: escaped };
  }
  if (isHostOf(hostname, "discord.com", "discordapp.com")) {
    return {
      content: text.slice(0, DISCORD_LENGTH),
      allowed_mentions: { parse: [] },
    };
  }
  if (
    isHostOf(
      hostname,
      "webhook.office.com",
      "logic.azure.com",
      "api.powerplatform.com",
    )
  ) {
    // Microsoft Teams, through a "webhook request" workflow
    return {
      type: "message",
      attachments: [
        {
          contentType: "application/vnd.microsoft.card.adaptive",
          content: {
            $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
            type: "AdaptiveCard",
            version: "1.4",
            body: [
              {
                type: "TextBlock",
                text: alert.subject,
                weight: "Bolder",
                wrap: true,
              },
              ...(alert.lines.length > 1
                ? alert.lines.map(({ text }) => ({
                    type: "TextBlock",
                    text,
                    wrap: true,
                  }))
                : []),
            ],
            // Cards show six buttons at most
            actions: alert.lines.slice(0, 6).map(({ item, url }) => ({
              type: "Action.OpenUrl",
              title: item.subject.name,
              url,
            })),
          },
        },
      ],
    };
  }
  return {
    source: "metamcp",
    title: alert.subject,
    text,
    alerts: alert.lines.map(({ item, text, url }) => ({ ...item, text, url })),
  };
}

export async function postAlert(url: string, alert: Alert): Promise<void> {
  const response = await guardedFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(webhookPayload(url, alert)),
    signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (!response.ok) {
    throw new Error(`The webhook answered HTTP ${response.status}`);
  }
}
