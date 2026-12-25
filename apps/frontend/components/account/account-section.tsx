import type { ReactNode } from "react";

/** A part of the account page: what it is about, then what can be changed. */
export function AccountSection({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-x-12 gap-y-5 border-t py-8 @3xl/account:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="max-w-prose text-sm text-muted-foreground">
          {description}
        </p>
      </div>
      <div className="max-w-2xl min-w-0">{children}</div>
    </section>
  );
}
