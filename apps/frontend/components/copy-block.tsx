"use client";

import { Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useCopy } from "@/hooks/useCopy";

/** Text to paste elsewhere, with a button that copies it. */
export function CopyBlock({ text, label }: { text: string; label: string }) {
  const copy = useCopy();
  return (
    <div className="relative">
      <pre
        tabIndex={0}
        aria-label={label}
        className="max-h-80 overflow-auto rounded-md border bg-muted/50 p-3 pr-14 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap"
      >
        {text}
      </pre>
      <Button
        variant="outline"
        size="icon"
        className="absolute top-1.5 right-1.5"
        aria-label={label}
        onClick={() => copy(text)}
      >
        <Copy aria-hidden />
      </Button>
    </div>
  );
}
