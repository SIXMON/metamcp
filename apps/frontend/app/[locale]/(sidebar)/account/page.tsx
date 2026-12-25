"use client";

import { CircleUser } from "lucide-react";

import { AccessSection } from "@/components/account/access-section";
import { AlertsSection } from "@/components/account/alerts-section";
import { PasswordSection } from "@/components/account/password-section";
import { TwoFactorSection } from "@/components/account/two-factor-section";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

export default function AccountPage() {
  const { t } = useTranslations();
  const { me } = useAccess();
  const { data: account, error } = trpc.frontend.account.get.useQuery();

  return (
    <div className="@container/account space-y-8">
      <PageHeader
        icon={CircleUser}
        title={t("account:title")}
        description={me && (me.name ? `${me.name}, ${me.email}` : me.email)}
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t("account:loadError", { error: error.message })}
        </p>
      ) : !account || !me ? (
        <div className="space-y-8">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-48" />
        </div>
      ) : (
        <div>
          {account.hasPassword && account.passwordSignIn && <PasswordSection />}
          {account.passwordSignIn && <TwoFactorSection account={account} />}
          <AccessSection account={account} />
          <AlertsSection email={me.email} />
        </div>
      )}
    </div>
  );
}
