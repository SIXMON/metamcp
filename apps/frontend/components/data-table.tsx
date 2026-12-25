"use client";

import {
  type Column,
  flexRender,
  type RowData,
  type Table as TableModel,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * Columns that matter less leave a table that gets narrow, rather than push
 * the others out of sight. By the width of the table, not of the window: the
 * menu takes its share of it.
 */
const SHOWN_FROM = {
  sm: "hidden @xl/table:table-cell",
  md: "hidden @3xl/table:table-cell",
  lg: "hidden @5xl/table:table-cell",
  xl: "hidden @7xl/table:table-cell",
} as const;

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars, unused-imports/no-unused-vars -- same parameters as the interface it extends
  interface ColumnMeta<TData extends RowData, TValue> {
    /** The narrowest table this column is part of. */
    shownFrom?: keyof typeof SHOWN_FROM;
    className?: string;
  }
}

function classOf<T>(column: Column<T>): string {
  const meta = column.columnDef.meta;
  return cn(
    meta?.shownFrom && SHOWN_FROM[meta.shownFrom],
    // Always within reach, even in a table wider than its place
    column.id === "actions" && "sticky right-0 w-0 bg-background text-right",
    meta?.className,
  );
}

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;

export function DataTable<T>({
  table,
  empty,
}: {
  table: TableModel<T>;
  /** Shown instead of the rows when there are none. */
  empty: ReactNode;
}) {
  const { rows } = table.getRowModel();
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map(({ id, column, getContext }) => {
                const sorted = column.getIsSorted();
                return (
                  <TableHead
                    key={id}
                    className={classOf(column)}
                    aria-sort={sorted ? ARIA_SORT[sorted] : undefined}
                  >
                    {flexRender(column.columnDef.header, getContext())}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              {row.getVisibleCells().map(({ id, column, getContext }) => (
                <TableCell
                  key={id}
                  className={cn("py-3 whitespace-normal", classOf(column))}
                >
                  {flexRender(column.columnDef.cell, getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
          {rows.length === 0 && (
            <TableRow>
              <TableCell
                colSpan={table.getVisibleLeafColumns().length}
                className="h-24 text-center whitespace-normal text-muted-foreground"
              >
                {empty}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

export function SortableHeader<T>({
  column,
  children,
}: {
  column: Column<T>;
  children: ReactNode;
}) {
  const sorted = column.getIsSorted();
  const Icon =
    sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-ml-2 gap-1.5 px-2"
      onClick={() => column.toggleSorting(sorted === "asc")}
    >
      {children}
      <Icon className={cn(!sorted && "text-muted-foreground")} aria-hidden />
    </Button>
  );
}

export function TableSearch({
  value,
  onChange,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  className?: string;
}) {
  return (
    <div className={cn("relative w-full sm:max-w-sm", className)}>
      <Search
        className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="pl-8"
      />
    </div>
  );
}
