"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTranslations } from "@/hooks/useTranslations";

/** A password being chosen: one field, that can be shown to check it. */
export function NewPasswordInput({
  onChange,
  ...props
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  "aria-describedby"?: string;
}) {
  const { t } = useTranslations();
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        {...props}
        name={props.id}
        type={visible ? "text" : "password"}
        autoComplete="new-password"
        onChange={(event) => onChange(event.target.value)}
        className="pr-10"
        minLength={8}
        maxLength={128}
        required
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute right-0.5 top-0.5 size-8 text-muted-foreground"
        onClick={() => setVisible((current) => !current)}
        aria-label={visible ? t("auth:hidePassword") : t("auth:showPassword")}
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </Button>
    </div>
  );
}
