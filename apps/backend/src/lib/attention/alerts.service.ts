import {
  type AccessPrincipal,
  type AlertSettings,
  type AttentionItem,
  DEFAULT_ALERT_KINDS,
  McpServerErrorStatusEnum,
  type TestAlertResponse,
  type UpdateAlertSettingsRequest,
} from "@repo/zod-types";

import logger from "@/utils/logger";

import { mcpServersRepository } from "../../db/repositories";
import {
  type AlertSettingsRow,
  attentionRepository,
} from "../../db/repositories/attention.repo";
import { usersRepository } from "../../db/repositories/users.repo";
import { accessService } from "../access/access.service";
import { hasCapability } from "../access/policy";
import { type Language, languageFrom } from "../mail/languages";
import { isMailConfigured } from "../mail/mailer";
import { reasonOf } from "../mcp-updates/failure-reason";
import { testServer } from "../metamcp/server-test";
import { mailAlert, postAlert } from "./alert-delivery";
import { type Alert, alertAbout, alertKey, testAlert } from "./alert-message";
import { attentionService } from "./attention.service";

/**
 * Tells people about the problems of what they are in charge of, by mail and
 * through a webhook of their choice: once per problem.
 */

const FIRST_RUN_MS = 2 * 60 * 1000;
const TICK_MS = 5 * 60 * 1000;

const defaults = (userId: string): AlertSettingsRow => ({
  user_id: userId,
  mail: true,
  webhook_url: null,
  kinds: DEFAULT_ALERT_KINDS,
  language: null,
});

/** The start and the end of an address: enough to recognise it. */
function previewUrl(address: string): string {
  const url = new URL(address);
  const rest = address.slice(address.indexOf(url.host) + url.host.length);
  return `${url.origin}/…${rest.length > 12 ? rest.slice(-4) : ""}`;
}

/**
 * Whoever may add MCP servers already makes MetaMCP connect to addresses of
 * their choice; a webhook must not give that to the others.
 */
const canUseWebhook = (principal: AccessPrincipal): boolean =>
  hasCapability(principal, "mcp_servers.create");

/** Sends an alert through every channel; null for the ones not in use. */
async function deliver(
  alert: Alert,
  channels: { mailTo: string | null; webhookUrl: string | null },
): Promise<TestAlertResponse> {
  const attempt = async (send: Promise<void>) => {
    try {
      await send;
      return { sent: true };
    } catch (error) {
      return { sent: false, error: reasonOf(error) };
    }
  };
  const [mail, webhook] = await Promise.all([
    channels.mailTo ? attempt(mailAlert(channels.mailTo, alert)) : null,
    channels.webhookUrl ? attempt(postAlert(channels.webhookUrl, alert)) : null,
  ]);
  return { mail, webhook };
}

function channelsOf(
  user: { email: string },
  settings: AlertSettingsRow,
  principal: AccessPrincipal,
) {
  return {
    mailTo: settings.mail && isMailConfigured() ? user.email : null,
    webhookUrl: canUseWebhook(principal) ? settings.webhook_url : null,
  };
}

/**
 * A connection can fail for a moment, and nobody tries again before a client
 * needs the server: it gets a second chance before anyone is disturbed.
 */
async function stillFails(item: AttentionItem): Promise<boolean> {
  if (item.kind !== "server_error" && item.kind !== "server_auth") return true;
  const server = await mcpServersRepository.findByUuid(item.subject.uuid);
  if (!server) return false;
  // MetaMCP gave up on this one: only a person starts it again
  if (server.error_status === McpServerErrorStatusEnum.enum.ERROR) return true;
  return !(await testServer(server)).success;
}

async function tell(user: {
  id: string;
  email: string;
  settings: AlertSettingsRow | null;
}): Promise<void> {
  const principal = await accessService.getPrincipal(user.id);
  if (!principal) return;
  const settings = user.settings ?? defaults(user.id);
  const channels = channelsOf(user, settings, principal);
  if (!channels.mailTo && !channels.webhookUrl) return;

  const items = (
    await attentionService.itemsFor(principal, { onlyInCharge: true })
  ).filter(({ kind }) => settings.kinds.includes(kind));
  const known = await attentionRepository.unresolvedAlerts(user.id);
  const current = new Set(items.map((item) => alertKey(item)));
  await attentionRepository.resolveAlerts(
    user.id,
    [...known].filter((key) => !current.has(key)),
  );

  const news = items.filter((item) => !known.has(alertKey(item)));
  const claimed = await attentionRepository.claimAlerts(
    user.id,
    news.map((item) => alertKey(item)),
  );
  const toTell: AttentionItem[] = [];
  const passed: string[] = [];
  for (const item of news) {
    if (!claimed.has(alertKey(item))) continue;
    if (await stillFails(item)) toTell.push(item);
    else passed.push(alertKey(item));
  }
  await attentionRepository.releaseAlerts(user.id, passed);
  if (toTell.length === 0) return;

  const alert = alertAbout(toTell, languageFrom(settings.language));
  const { mail, webhook } = await deliver(alert, channels);
  for (const result of [mail, webhook]) {
    if (result?.error) logger.warn(`Could not send an alert: ${result.error}`);
  }
  if (!mail?.sent && !webhook?.sent) {
    await attentionRepository.releaseAlerts(
      user.id,
      toTell.map((item) => alertKey(item)),
    );
  }
}

export const alertsService = {
  async settingsOf(principal: AccessPrincipal): Promise<AlertSettings> {
    const settings =
      (await attentionRepository.getSettings(principal.userId)) ??
      defaults(principal.userId);
    return {
      mail: settings.mail,
      kinds: settings.kinds,
      webhookPreview: settings.webhook_url
        ? previewUrl(settings.webhook_url)
        : null,
      mailAvailable: isMailConfigured(),
      webhookAvailable: canUseWebhook(principal),
    };
  },

  async update(
    principal: AccessPrincipal,
    input: UpdateAlertSettingsRequest,
  ): Promise<void> {
    if (input.webhookUrl && !canUseWebhook(principal)) {
      throw new Error(
        "Access denied: a webhook requires the permission to add MCP servers. Ask an administrator.",
      );
    }
    const before = await attentionRepository.getSettings(principal.userId);
    await attentionRepository.saveSettings({
      user_id: principal.userId,
      mail: input.mail,
      kinds: [...new Set(input.kinds)],
      webhook_url:
        input.webhookUrl === undefined
          ? (before?.webhook_url ?? null)
          : input.webhookUrl,
      language: input.language
        ? languageFrom(input.language)
        : (before?.language ?? null),
    });
  },

  /** Sends a message through the saved channels, to see whether they work. */
  async test(principal: AccessPrincipal): Promise<TestAlertResponse> {
    const user = await usersRepository.findById(principal.userId);
    if (!user) return { mail: null, webhook: null };
    const settings =
      (await attentionRepository.getSettings(user.id)) ?? defaults(user.id);
    const language: Language = languageFrom(settings.language);
    return deliver(testAlert(language), channelsOf(user, settings, principal));
  },
};

export async function sendAlerts(): Promise<void> {
  // One after the other: whatever they share is only tried again once
  for (const user of await attentionRepository.recipients()) {
    try {
      await tell(user);
    } catch (error) {
      logger.error(`Could not tell user ${user.id} about problems:`, error);
    }
  }
  await attentionRepository.forgetOldAlerts();
}

let timer: NodeJS.Timeout | undefined;

export function startAlerts(): void {
  const run = async () => {
    try {
      await sendAlerts();
    } catch (error) {
      logger.error("Sending alerts failed:", error);
    }
    timer = setTimeout(run, TICK_MS);
    timer.unref();
  };
  clearTimeout(timer);
  timer = setTimeout(run, FIRST_RUN_MS);
  timer.unref();
}
