"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { TableSearch } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslations } from "@/hooks/useTranslations";
import type { PaginatedSearchResult } from "@/types/search";

import CardGrid from "./components/CardGrid";
import { PaginationUi } from "./components/PaginationUi";

const PAGE_SIZE = 6;
const TYPING_PAUSE_MS = 400;

function Catalogue() {
  const { t } = useTranslations();
  const fromUrl = useSearchParams().get("query") ?? "";
  const [typed, setTyped] = useState(fromUrl);
  const [query, setQuery] = useState(fromUrl);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(typed);
      setPage(1);
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const offset = (page - 1) * PAGE_SIZE;
  const { data, error, isLoading, refetch } = useQuery<PaginatedSearchResult>({
    queryKey: ["search", query, offset],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const response = await fetch(
        `/service/search?query=${encodeURIComponent(query)}&pageSize=${PAGE_SIZE}&offset=${offset}`,
      );
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      return response.json();
    },
  });
  const pages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Search}
        title={t("search:title")}
        description={t("search:description")}
      />
      <TableSearch
        label={t("search:searchPlaceholder")}
        value={typed}
        onChange={setTyped}
      />
      {error ? (
        <div role="alert" className="rounded-lg border p-8 text-center">
          <p className="font-medium">{t("search:searchError")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{error.message}</p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => void refetch()}
          >
            {t("search:tryAgain")}
          </Button>
        </div>
      ) : isLoading || !data ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4">
          {Array.from({ length: PAGE_SIZE }, (_, index) => (
            <Skeleton key={index} className="h-64 rounded-xl" />
          ))}
        </div>
      ) : Object.keys(data.results).length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {t("search:noResults")}
        </p>
      ) : (
        <CardGrid items={data.results} />
      )}
      {pages > 1 && (
        <PaginationUi
          currentPage={page}
          totalPages={pages}
          onPageChange={setPage}
        />
      )}
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense>
      <Catalogue />
    </Suspense>
  );
}
