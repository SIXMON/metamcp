"use client";

import {
  ChevronsUpDown,
  CircleUser,
  Languages,
  LogOut,
  SunMoon,
} from "lucide-react";
import Link from "next/link";

import { RoleBadge } from "@/components/access/access-badges";
import { UserAvatar } from "@/components/access/user-avatar";
import { LanguageChoices } from "@/components/language-switcher";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { ThemeChoices } from "@/components/ui/theme-toggle";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { authClient } from "@/lib/auth-client";
import { getLocalizedPath } from "@/lib/i18n";
import { trpc } from "@/lib/trpc";

const iconClass = "size-4 text-muted-foreground";

/** Who is signed in; the menu holds what concerns them rather than MetaMCP. */
export function AccountMenu() {
  const { t, locale } = useTranslations();
  const { me } = useAccess();
  const version = trpc.frontend.config.getVersion.useQuery(undefined, {
    staleTime: Infinity,
  });

  const signOut = async () => {
    await authClient.signOut();
    window.location.href = getLocalizedPath("/login", locale);
  };

  if (!me) {
    return (
      <div className="flex h-12 items-center gap-2 px-2">
        <Skeleton className="size-7 rounded-full" />
        <Skeleton className="h-4 flex-1" />
      </div>
    );
  }

  const name = me.name || me.email;
  const groups = me.groups.filter((group) => group.systemKey !== "everyone");

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              aria-label={t("navigation:accountMenu", { name })}
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <UserAvatar
                name={me.name}
                email={me.email}
                image={me.image}
                seed={me.userId}
                size="sm"
              />
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium">{name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {me.email}
                </span>
              </span>
              <ChevronsUpDown className="ml-auto text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            className="w-(--radix-dropdown-menu-trigger-width) min-w-60"
          >
            <DropdownMenuLabel className="flex flex-wrap items-center gap-1.5 font-normal">
              <RoleBadge role={me.role} />
              {groups.map((group) => (
                <span
                  key={group.uuid}
                  className="inline-flex h-6 max-w-36 items-center rounded-md border px-2 text-xs text-muted-foreground"
                  title={group.name}
                >
                  <span className="truncate">{group.name}</span>
                </span>
              ))}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href={getLocalizedPath("/account", locale)}>
                <CircleUser className={iconClass} />
                {t("navigation:account")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="gap-2">
                <Languages className={iconClass} />
                {t("common:language")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <LanguageChoices />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="gap-2">
                <SunMoon className={iconClass} />
                {t("common:theme.label")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <ThemeChoices />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={signOut}>
              <LogOut className={iconClass} />
              {t("auth:signOut")}
            </DropdownMenuItem>
            {version.data && (
              <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
                MetaMCP {version.data}
              </p>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
