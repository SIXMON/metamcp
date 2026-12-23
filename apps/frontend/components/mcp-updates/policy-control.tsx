"use client";

import {
  type UpdatePolicy,
  UpdatePolicyEnum,
  type VersionChange,
  VersionChangeEnum,
} from "@repo/zod-types";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTranslations } from "@/hooks/useTranslations";
import { useUpdatePolicy } from "@/hooks/useVersionActions";
import { isCommit, type ServerVersion } from "@/lib/server-versions";

/** What MetaMCP does when an update is out: tell, install, or nothing. */
export function PolicyControl({ server }: { server: ServerVersion }) {
  const { t } = useTranslations();
  const update = useUpdatePolicy();
  const uuid = server.serverUuid;
  const policy = (update.isPending && update.variables.policy) || server.policy;
  const level =
    (update.isPending && update.variables.autoLevel) || server.autoLevel;

  if (!server.canUpdate) {
    return (
      <span className="text-sm text-muted-foreground">
        {t(`updates:policy.${server.policy}`)}
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={policy}
        onValueChange={(value: UpdatePolicy) =>
          update.mutate({ uuid, policy: value })
        }
        disabled={update.isPending}
      >
        <SelectTrigger
          size="sm"
          aria-label={`${t("updates:policy.label")}: ${server.serverName}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-w-80">
          {UpdatePolicyEnum.options.map((option) => (
            <SelectItem
              key={option}
              value={option}
              description={t(`updates:policy.${option}Help`)}
            >
              {t(`updates:policy.${option}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* Nothing tells how much a commit changes */}
      {policy === "auto" && !isCommit(server.latestVersion) && (
        <span className="inline-flex items-center gap-2">
          <span className="text-xs text-muted-foreground" aria-hidden>
            {t("updates:policy.level")}
          </span>
          <Select
            value={level}
            onValueChange={(value: VersionChange) =>
              update.mutate({ uuid, autoLevel: value })
            }
            disabled={update.isPending}
          >
            <SelectTrigger
              size="sm"
              aria-label={`${t("updates:policy.level")}: ${server.serverName}`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VersionChangeEnum.options.map((option) => (
                <SelectItem key={option} value={option}>
                  {t(`updates:policy.levels.${option}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </span>
      )}
    </div>
  );
}
