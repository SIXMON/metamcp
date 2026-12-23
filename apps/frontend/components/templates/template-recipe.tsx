"use client";

import type { TemplateConfig } from "@repo/zod-types";

import { recipeLines, splitPlaceholders } from "@/lib/server-templates";

/** What a template starts or reaches, the values of each server apart. */
export function TemplateRecipe({ config }: { config: TemplateConfig }) {
  return (
    <div className="space-y-1 rounded-md bg-muted/60 px-4 py-3 font-mono text-xs leading-6 [overflow-wrap:anywhere]">
      {recipeLines(config).map((line, index) => (
        <p key={index}>
          {splitPlaceholders(line).map((part, position) =>
            part.isValue ? (
              <ValueName key={position} name={part.text} />
            ) : (
              <span key={position} className="whitespace-pre-wrap">
                {part.text}
              </span>
            ),
          )}
        </p>
      ))}
    </div>
  );
}

/** A value that each server gives. */
export function ValueName({ name }: { name: string }) {
  return (
    <span className="inline-block max-w-full rounded border border-tone-editor/25 bg-tone-editor/10 px-1.5 font-mono text-xs leading-5 text-tone-editor">
      {name}
    </span>
  );
}
