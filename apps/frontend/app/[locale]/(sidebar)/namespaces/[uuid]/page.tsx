"use client";

import { ArrowLeft, CircleAlert, Copy, Pencil, Share2 } from "lucide-react";
import { notFound } from "next/navigation";
import { use, useState } from "react";
import { toast } from "sonner";

import { AccessBadge } from "@/components/access/access-badges";
import { OwnerLabel } from "@/components/access/owner-label";
import { ReadOnlyBanner } from "@/components/access/read-only-banner";
import { ShareDialog } from "@/components/access/share-dialog";
import { ShortDate } from "@/components/date-time";
import { Link } from "@/components/link";
import { NamespaceDialog } from "@/components/namespaces/namespace-dialog";
import { NamespaceMarks } from "@/components/namespaces/namespace-marks";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { hasAccessLevel, useAccess } from "@/hooks/useAccess";
import { useCopy } from "@/hooks/useCopy";
import { useRouter } from "@/hooks/useRouter";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

import { NamespaceServersTable } from "./components/namespace-servers-table";
import { NamespaceTools } from "./components/namespace-tools";

export default function NamespaceDetailPage({
  params,
}: {
  params: Promise<{ uuid: string }>;
}) {
  const { uuid } = use(params);
  const router = useRouter();
  const { t } = useTranslations();
  const { me, can } = useAccess();
  const copy = useCopy();
  const utils = trpc.useUtils();
  const [shareOpen, setShareOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const { data, error, isLoading, refetch } =
    trpc.frontend.namespaces.get.useQuery({ uuid });
  const namespace = data?.data;

  const deleteFailed = (message?: string) => {
    toast.error(t("namespaces:failedToDeleteNamespace"), {
      description: message || t("common:unexpectedError"),
    });
    setDeleteOpen(false);
  };
  const remove = trpc.frontend.namespaces.delete.useMutation({
    onSuccess: (result) => {
      if (!result.success) return deleteFailed(result.message);
      utils.frontend.namespaces.list.invalidate();
      utils.frontend.endpoints.list.invalidate();
      toast.success(t("namespaces:namespaceDeletedSuccess"));
      router.push("/namespaces");
    },
    onError: (failure) => deleteFailed(failure.message),
  });

  const back = (
    <Button variant="ghost" size="sm" className="-ml-2.5" asChild>
      <Link href="/namespaces">
        <ArrowLeft aria-hidden />
        {t("namespaces:detail.backToNamespaces")}
      </Link>
    </Button>
  );

  if (error) {
    return (
      <div className="space-y-6">
        {back}
        <div
          role="alert"
          className="rounded-lg border border-dashed p-12 text-center"
        >
          <CircleAlert
            className="mx-auto size-10 text-destructive"
            aria-hidden
          />
          <h1 className="mt-4 text-lg font-semibold">
            {t("namespaces:detail.errorLoadingNamespace")}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
          <Button onClick={() => refetch()} className="mt-4" variant="outline">
            {t("namespaces:detail.retry")}
          </Button>
        </div>
      </div>
    );
  }
  if (isLoading) {
    return (
      <div className="space-y-6">
        {back}
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!namespace) notFound();

  const canEdit = hasAccessLevel(namespace.access, "edit");
  const canManage = hasAccessLevel(namespace.access, "manage");
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {back}
          <div className="flex flex-wrap items-center gap-2">
            {canManage && can("resources.share") && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShareOpen(true)}
              >
                <Share2 aria-hidden />
                {t("access:share.action")}
              </Button>
            )}
            {canEdit && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditOpen(true)}
              >
                <Pencil aria-hidden />
                {t("namespaces:editNamespace")}
              </Button>
            )}
            {canManage && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setDeleteOpen(true)}
              >
                {t("namespaces:deleteNamespace")}
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight break-words">
            {namespace.name}
          </h1>
          {namespace.description && (
            <p className="max-w-prose text-muted-foreground">
              {namespace.description}
            </p>
          )}
          <NamespaceMarks namespace={namespace} />
        </div>

        <dl className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div className="flex items-center gap-2">
            <dt className="text-muted-foreground">
              {t("access:owner.column")}
            </dt>
            <dd className="flex items-center gap-2">
              <OwnerLabel owner={namespace.owner} currentUserId={me?.userId} />
              {namespace.access?.reason !== "owner" && (
                <AccessBadge access={namespace.access} />
              )}
            </dd>
          </div>
          <div className="flex items-center gap-2">
            <dt className="text-muted-foreground">{t("namespaces:created")}</dt>
            <dd>
              <ShortDate date={namespace.created_at} />
            </dd>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <dt className="text-muted-foreground">
              {t("namespaces:detail.uuid")}
            </dt>
            <dd className="flex min-w-0 items-center gap-1">
              <code className="truncate font-mono text-xs">
                {namespace.uuid}
              </code>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={t("namespaces:detail.copyUuid")}
                onClick={() => copy(namespace.uuid)}
              >
                <Copy aria-hidden />
              </Button>
            </dd>
          </div>
        </dl>
      </div>

      <ReadOnlyBanner
        access={namespace.access}
        owner={namespace.owner}
        kind="namespace"
      />

      <section aria-labelledby="namespace-servers" className="space-y-4">
        <h2 id="namespace-servers" className="text-lg font-semibold">
          {t("namespaces:mcpServers")}
        </h2>
        <NamespaceServersTable
          servers={namespace.servers}
          namespaceUuid={namespace.uuid}
          canEdit={canEdit}
        />
      </section>

      <NamespaceTools namespace={namespace} />

      <ShareDialog
        resourceType="namespace"
        resourceUuid={namespace.uuid}
        resourceName={namespace.name}
        open={shareOpen}
        onOpenChange={setShareOpen}
      />
      <NamespaceDialog
        namespace={namespace}
        open={editOpen}
        onOpenChange={setEditOpen}
      />
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("namespaces:deleteNamespace")}</DialogTitle>
            <DialogDescription>
              {t("namespaces:deleteNamespaceDescription", {
                name: namespace.name,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteOpen(false)}
              disabled={remove.isPending}
            >
              {t("common:cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => remove.mutate({ uuid: namespace.uuid })}
              disabled={remove.isPending}
            >
              {t(
                remove.isPending
                  ? "common:deleting"
                  : "namespaces:deleteNamespace",
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
