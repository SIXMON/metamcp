import type {
  AccessPrincipal,
  AlertSettings,
  GetAttentionResponse,
  TestAlertResponse,
  UpdateAlertSettingsRequest,
} from "@repo/zod-types";

import { alertsService } from "../lib/attention/alerts.service";
import { attentionService } from "../lib/attention/attention.service";

export const attentionImplementations = {
  get: async (principal: AccessPrincipal): Promise<GetAttentionResponse> => {
    const [items, progress] = await Promise.all([
      attentionService.itemsFor(principal, { onlyInCharge: false }),
      attentionService.progressOf(principal),
    ]);
    return { items, progress };
  },

  getAlertSettings: (principal: AccessPrincipal): Promise<AlertSettings> =>
    alertsService.settingsOf(principal),

  updateAlertSettings: async (
    input: UpdateAlertSettingsRequest,
    principal: AccessPrincipal,
  ): Promise<AlertSettings> => {
    await alertsService.update(principal, input);
    return alertsService.settingsOf(principal);
  },

  testAlert: (principal: AccessPrincipal): Promise<TestAlertResponse> =>
    alertsService.test(principal),
};
