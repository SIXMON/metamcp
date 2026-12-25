"use client";

import { Blocks, Laptop, Smartphone } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { RelativeTime } from "@/components/date-time";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/hooks/useTranslations";
import { deviceName } from "@/lib/device-name";
import { type RouterOutputs, trpc } from "@/lib/trpc";

import { AccountSection } from "./account-section";

type Account = RouterOutputs["frontend"]["account"]["get"];

/** Browsers and MCP clients that act in the name of the person. */
export function AccessSection({ account }: { account: Account }) {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const options = {
    onSuccess: () => {
      toast.success(t("account:access.signedOut"));
    },
    onError: (error: { message: string }) => {
      toast.error(t("account:errors.generic"), { description: error.message });
    },
    onSettled: () => utils.frontend.account.get.invalidate(),
  };
  const revokeSession =
    trpc.frontend.account.revokeSession.useMutation(options);
  const revokeClient = trpc.frontend.account.revokeClient.useMutation(options);
  const revokeOthers = trpc.frontend.account.revokeOthers.useMutation(options);
  const { sessions, clients } = account;

  return (
    <AccountSection
      title={t("account:access.title")}
      description={t("account:access.description")}
    >
      <div className="space-y-4">
        <ul className="divide-y rounded-md border">
          {sessions.map((session) => {
            const { browser, system, isPhone } = deviceName(session.userAgent);
            const name =
              browser && system
                ? t("account:access.browserOn", { browser, system })
                : (browser ?? system ?? t("account:access.unknownDevice"));
            return (
              <Access
                key={session.id}
                icon={isPhone ? <Smartphone /> : <Laptop />}
                name={name}
                details={
                  session.current ? (
                    <span className="font-medium text-tone-sso">
                      {t("account:access.thisOne")}
                    </span>
                  ) : (
                    <>
                      {t("account:access.lastUsed")}{" "}
                      <RelativeTime date={session.lastUsedAt} />
                      {session.ipAddress && ` (${session.ipAddress})`}
                    </>
                  )
                }
                action={
                  !session.current && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={revokeSession.isPending}
                      aria-label={t("account:access.signOutOf", { name })}
                      onClick={() => revokeSession.mutate({ id: session.id })}
                    >
                      {t("account:access.signOut")}
                    </Button>
                  )
                }
              />
            );
          })}
          {clients.map((client) => (
            <Access
              key={client.clientId}
              icon={<Blocks />}
              name={client.name}
              details={
                <>
                  {t("account:access.clientSince")}{" "}
                  <RelativeTime date={client.since} />
                </>
              }
              action={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={revokeClient.isPending}
                  aria-label={t("account:access.signOutOf", {
                    name: client.name,
                  })}
                  onClick={() =>
                    revokeClient.mutate({ clientId: client.clientId })
                  }
                >
                  {t("account:access.signOut")}
                </Button>
              }
            />
          ))}
        </ul>
        {sessions.length + clients.length > 1 && (
          <Button
            variant="outline"
            disabled={revokeOthers.isPending}
            onClick={() => revokeOthers.mutate()}
          >
            {t("account:access.signOutOthers")}
          </Button>
        )}
      </div>
    </AccountSection>
  );
}

function Access({
  icon,
  name,
  details,
  action,
}: {
  icon: ReactNode;
  name: string;
  details: ReactNode;
  action: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 p-3">
      <span
        className="shrink-0 text-muted-foreground [&>svg]:size-5"
        aria-hidden
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium break-words">{name}</p>
        <p className="text-muted-foreground">{details}</p>
      </div>
      {action}
    </li>
  );
}
