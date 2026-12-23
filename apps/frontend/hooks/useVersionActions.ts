"use client";

import type { UseTRPCMutationResult } from "@trpc/react-query/shared";
import { toast } from "sonner";

import { useTranslations } from "@/hooks/useTranslations";
import {
  type RouterError,
  type RouterInputs,
  type RouterOutputs,
  trpc,
} from "@/lib/trpc";

type Inputs = RouterInputs["frontend"]["mcpUpdates"];
type Outputs = RouterOutputs["frontend"]["mcpUpdates"];
type Action<Name extends keyof Outputs> = UseTRPCMutationResult<
  Outputs[Name],
  RouterError,
  Inputs[Name],
  unknown
>;

/** Checks one server, or every server the user can edit. */
export function useCheckUpdates(): Action<"check"> {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const failed = (description?: string) =>
    toast.error(t("updates:checkFailed"), { description });
  return trpc.frontend.mcpUpdates.check.useMutation({
    onSuccess: async (result) => {
      if (!result.success) {
        failed(result.message);
      } else if (result.failed > 0) {
        toast.warning(
          t("updates:checkedWithFailures", {
            count: result.checked + result.failed,
            failed: result.failed,
          }),
        );
      } else {
        toast.success(t("updates:checked", { count: result.checked }));
      }
      await utils.frontend.mcpUpdates.invalidate();
    },
    onError: (error) => failed(error.message),
  });
}

/** Changes what happens when an update is out, or skips a version. */
export function useUpdatePolicy(): Action<"setPolicy"> {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const failed = (description?: string) =>
    toast.error(t("updates:actions.policyFailed"), { description });
  return trpc.frontend.mcpUpdates.setPolicy.useMutation({
    onSuccess: async (result) => {
      if (!result.success) failed(result.message);
      await utils.frontend.mcpUpdates.invalidate();
    },
    onError: (error) => failed(error.message),
  });
}
