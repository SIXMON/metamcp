"use client";

import type { Capability } from "@repo/zod-types";
import {
  ChartColumn,
  CircleArrowUp,
  FileTerminal,
  Fingerprint,
  History,
  House,
  Key,
  Link as LinkIcon,
  LucideIcon,
  Package,
  ScrollText,
  Search,
  SearchCode,
  Server,
  Settings,
  ShieldHalf,
  UserCog,
  Users,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { AccountMenu } from "@/components/account-menu";
import { LogsStatusIndicator } from "@/components/logs-status-indicator";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { useAccess } from "@/hooks/useAccess";
import { useServerVersions } from "@/hooks/useServerVersions";
import { useTranslations } from "@/hooks/useTranslations";
import { getLocalizedPath, getPathnameWithoutLocale } from "@/lib/i18n";
import { hasUpdate, needsAttention } from "@/lib/server-versions";
import { trpc } from "@/lib/trpc";

type MenuItem = {
  title: string;
  path: string;
  icon: LucideIcon;
  /** Hidden unless the user holds this capability (admins hold them all). */
  capability?: Capability;
  /** How many things wait there, for the user to see. */
  count?: number;
};

function isActivePath(current: string, path: string): boolean {
  return current === path || (path !== "/" && current.startsWith(`${path}/`));
}

function NavItems({ items }: { items: MenuItem[] }) {
  const { locale } = useTranslations();
  const pathname = getPathnameWithoutLocale(usePathname() ?? "/");
  return (
    <>
      {items.map((item) => (
        <SidebarMenuItem key={item.path}>
          <SidebarMenuButton
            asChild
            isActive={isActivePath(pathname, item.path)}
          >
            <Link href={getLocalizedPath(item.path, locale)}>
              <item.icon />
              <span>{item.title}</span>
            </Link>
          </SidebarMenuButton>
          {Boolean(item.count) && (
            <SidebarMenuBadge>{item.count}</SidebarMenuBadge>
          )}
        </SidebarMenuItem>
      ))}
    </>
  );
}

function LiveLogsMenuItem() {
  const { t, locale } = useTranslations();
  const pathname = getPathnameWithoutLocale(usePathname() ?? "/");

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={isActivePath(pathname, "/live-logs")}
      >
        <Link href={getLocalizedPath("/live-logs", locale)}>
          <FileTerminal />
          <span>{t("navigation:liveLogs")}</span>
          <LogsStatusIndicator />
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export default function SidebarLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { t, locale } = useTranslations();
  const { me, isAdmin, can } = useAccess();
  const { data: versions } = useServerVersions();
  const attention = trpc.frontend.attention.get.useQuery(undefined, {
    staleTime: 60_000,
  });
  // `me` is only known once hydrated, like the count must be
  const updates = me
    ? versions?.filter(
        (server) =>
          server.canUpdate && (hasUpdate(server) || needsAttention(server)),
      ).length
    : undefined;

  // Updates have a count of their own
  const toDeal = me
    ? attention.data?.items.filter(({ kind }) => kind !== "update").length
    : undefined;

  const applicationItems: MenuItem[] = [
    {
      title: t("navigation:home"),
      path: "/",
      icon: House,
      count: toDeal,
    },
    {
      title: t("navigation:exploreMcpServers"),
      path: "/search",
      icon: Search,
      capability: "mcp_servers.create" as const,
    },
    { title: t("navigation:mcpServers"), path: "/mcp-servers", icon: Server },
    {
      title: t("navigation:updates"),
      path: "/updates",
      icon: CircleArrowUp,
      count: updates,
    },
    {
      title: t("navigation:metamcpNamespaces"),
      path: "/namespaces",
      icon: Package,
    },
    {
      title: t("navigation:metamcpEndpoints"),
      path: "/endpoints",
      icon: LinkIcon,
    },
    {
      title: t("navigation:mcpInspector"),
      path: "/mcp-inspector",
      icon: SearchCode,
      capability: "inspector.use" as const,
    },
    { title: t("navigation:apiKeys"), path: "/api-keys", icon: Key },
    { title: t("navigation:usage"), path: "/usage", icon: ChartColumn },
    { title: t("navigation:auditLogs"), path: "/audit-logs", icon: History },
  ].filter((item) => !item.capability || can(item.capability));

  const adminItems: MenuItem[] = [
    { title: t("navigation:users"), path: "/admin/users", icon: UserCog },
    { title: t("navigation:groups"), path: "/admin/groups", icon: Users },
    { title: t("navigation:roles"), path: "/admin/roles", icon: ShieldHalf },
    { title: t("navigation:sso"), path: "/admin/sso", icon: Fingerprint },
    {
      title: t("navigation:activity"),
      path: "/admin/activity",
      icon: ScrollText,
    },
    { title: t("navigation:settings"), path: "/settings", icon: Settings },
  ];

  return (
    <SidebarProvider>
      <a
        href="#content"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {t("common:sidebar.skip")}
      </a>
      <Sidebar>
        <SidebarHeader className="px-4 py-3">
          <Link
            href={getLocalizedPath("/", locale)}
            className="flex items-center gap-3 rounded-md outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Image
              src="/favicon.ico"
              alt=""
              width={256}
              height={256}
              className="size-9"
            />
            <span className="text-xl font-semibold">MetaMCP</span>
          </Link>
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>{t("navigation:application")}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <NavItems items={applicationItems} />
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          {isAdmin && (
            <SidebarGroup>
              <SidebarGroupLabel>
                {t("navigation:administration")}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <NavItems items={adminItems} />
                  <LiveLogsMenuItem />
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}
        </SidebarContent>

        <SidebarFooter className="border-t">
          <AccountMenu />
        </SidebarFooter>
      </Sidebar>
      <SidebarInset id="content" tabIndex={-1} className="outline-none">
        <header className="flex h-14 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-[[data-collapsible=icon]]/sidebar-wrapper:h-12">
          <div className="flex items-center gap-2 px-4">
            <SidebarTrigger className="ml-1 cursor-pointer" />
            <Separator orientation="vertical" className="mr-2 h-4" />
          </div>
        </header>
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 pt-0">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
