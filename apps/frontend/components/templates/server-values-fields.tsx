"use client";

import type { TemplateVariable } from "@repo/zod-types";
import { Eye, EyeOff } from "lucide-react";
import { type ComponentProps, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useTranslations } from "@/hooks/useTranslations";

/** The values a template asks one server for. */
export function ServerValuesFields({
  idPrefix,
  variables,
  values,
  missing = [],
  onChange,
}: {
  idPrefix: string;
  variables: TemplateVariable[];
  values: Record<string, string>;
  /** Values the server already does without: the rest can still be saved. */
  missing?: string[];
  onChange: (values: Record<string, string>) => void;
}) {
  const { t } = useTranslations();
  if (variables.length === 0) return null;
  return (
    <fieldset className="min-w-0 space-y-4">
      <legend className="text-sm font-semibold">
        {t("templates:values.title")}
      </legend>
      {variables.map((variable) => {
        const id = `${idPrefix}-${variable.name}`;
        const helpId = `${id}-help`;
        const Field = variable.secret ? SecretInput : ValueInput;
        return (
          <div key={variable.name} className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <label
                htmlFor={id}
                className="font-mono text-sm font-medium [overflow-wrap:anywhere]"
              >
                {variable.name}
              </label>
              {variable.optional && (
                <span className="text-xs text-muted-foreground">
                  {t("templates:values.optional")}
                </span>
              )}
            </div>
            {variable.description && (
              <p id={helpId} className="text-xs text-muted-foreground">
                {variable.description}
              </p>
            )}
            <Field
              id={id}
              name={id}
              value={values[variable.name] ?? ""}
              onChange={(value) =>
                onChange({ ...values, [variable.name]: value })
              }
              required={!variable.optional && !missing.includes(variable.name)}
              aria-describedby={variable.description ? helpId : undefined}
            />
          </div>
        );
      })}
    </fieldset>
  );
}

type FieldProps = {
  value: string;
  onChange: (value: string) => void;
} & Pick<
  ComponentProps<"input">,
  "id" | "name" | "required" | "aria-describedby"
>;

// An identifier, not prose, and nothing a browser should remember
const PLAIN_TEXT = {
  autoComplete: "off",
  autoCapitalize: "none",
  autoCorrect: "off",
  spellCheck: false,
} as const;

function ValueInput({ value, onChange, ...props }: FieldProps) {
  // A private key or a certificate: a single line would lose its line breaks
  const Element = value.includes("\n") ? Textarea : Input;
  return (
    <Element
      {...props}
      {...PLAIN_TEXT}
      value={value}
      onChange={(
        event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) => onChange(event.target.value)}
      className="font-mono"
    />
  );
}

function SecretInput(props: FieldProps) {
  const { t } = useTranslations();
  const [visible, setVisible] = useState(false);
  const { value, onChange, ...rest } = props;
  if (value.includes("\n")) return <ValueInput {...props} />;
  return (
    <div className="relative">
      <Input
        {...rest}
        {...PLAIN_TEXT}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="pr-10 font-mono"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute right-0.5 top-0.5 size-8 text-muted-foreground"
        onClick={() => setVisible((current) => !current)}
        aria-pressed={visible}
        aria-controls={rest.id}
        aria-label={t("templates:values.show")}
      >
        {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </Button>
    </div>
  );
}
