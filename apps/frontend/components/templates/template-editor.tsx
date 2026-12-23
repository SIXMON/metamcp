"use client";

import {
  McpServerTypeEnum,
  type SaveServerTemplateResponse,
  type TemplateVariable,
} from "@repo/zod-types";
import { CircleAlert } from "lucide-react";
import {
  type ComponentProps,
  type FormEvent,
  type ReactNode,
  useId,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/hooks/useAccess";
import {
  useRefreshTemplates,
  useReportSaved,
} from "@/hooks/useServerTemplates";
import { useTranslations } from "@/hooks/useTranslations";
import {
  EMPTY_TEMPLATE,
  type ServerDraft,
  type ServerTemplate,
  type TemplateText,
  toConfig,
  toInput,
  toText,
  variablesOf,
} from "@/lib/server-templates";
import { trpc } from "@/lib/trpc";

import { ValueName } from "./template-recipe";

export type EditorTarget =
  | { kind: "new" }
  | { kind: "draft"; draft: ServerDraft; organisation: boolean }
  | { kind: "edit"; template: ServerTemplate };

export function TemplateEditor({
  target,
  onClose,
}: {
  target: EditorTarget | null;
  onClose: () => void;
}) {
  const { t } = useTranslations();
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {target && (
          <>
            <DialogHeader>
              <DialogTitle className="pr-6 leading-snug">
                {target.kind === "edit"
                  ? t("templates:editor.editTitle", {
                      name: target.template.name,
                    })
                  : t("templates:editor.createTitle")}
              </DialogTitle>
              <DialogDescription>
                {t("templates:editor.help", { example: "{{TOKEN}}" })}
              </DialogDescription>
            </DialogHeader>
            <EditorForm target={target} onClose={onClose} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditorForm({
  target,
  onClose,
}: {
  target: EditorTarget;
  onClose: () => void;
}) {
  const { t } = useTranslations();
  const { isAdmin, can } = useAccess();
  const refresh = useRefreshTemplates();
  const reportSaved = useReportSaved();
  const id = useId();
  const canRunCommands = can("mcp_servers.create_stdio");
  const edited = target.kind === "edit" ? target.template : null;
  const draft = target.kind === "draft" ? target.draft : null;

  const [text, setText] = useState<TemplateText>(() =>
    draft
      ? toText(draft.template)
      : edited?.config
        ? toText({ ...edited, ...edited.config })
        : {
            ...EMPTY_TEMPLATE,
            type: canRunCommands ? "STDIO" : "STREAMABLE_HTTP",
          },
  );
  const [described, setDescribed] = useState<
    ReadonlyMap<string, TemplateVariable>
  >(
    () =>
      new Map(
        (draft?.template ?? edited)?.variables.map((variable) => [
          variable.name,
          variable,
        ]),
      ),
  );
  const [organisation, setOrganisation] = useState(
    target.kind === "draft" && target.organisation,
  );
  const [refusal, setRefusal] = useState<string | null>(null);

  const saved = {
    onSuccess: async (result: SaveServerTemplateResponse) => {
      if (!result.success) {
        setRefusal(result.message ?? t("templates:editor.failed"));
        return;
      }
      reportSaved(
        t(edited ? "templates:result.saved" : "templates:result.created"),
        result,
      );
      onClose();
      await refresh();
    },
    onError: (error: { message: string }) => setRefusal(error.message),
  };
  const create = trpc.frontend.serverTemplates.create.useMutation(saved);
  const update = trpc.frontend.serverTemplates.update.useMutation(saved);
  const isSaving = create.isPending || update.isPending;

  const variables = variablesOf(toConfig(text), described);
  const known = new Set(edited?.variables.map(({ name }) => name));
  const followers = edited?.serverCount ?? 0;
  const stdio = text.type === McpServerTypeEnum.enum.STDIO;

  const set = (field: keyof TemplateText) => (value: string) =>
    setText((current) => ({ ...current, [field]: value }));
  const describe = (variable: TemplateVariable) =>
    setDescribed((current) => new Map(current).set(variable.name, variable));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setRefusal(null);
    const template = toInput(text, described);
    if (edited) {
      update.mutate({ uuid: edited.uuid, template });
    } else {
      create.mutate({
        template,
        organisation,
        serverUuids: draft?.servers.map(({ uuid }) => uuid) ?? [],
      });
    }
  };

  const field = (name: keyof TemplateText) => ({
    id: `${id}-${name}`,
    value: text[name],
    onChange: set(name),
  });

  return (
    <form onSubmit={submit} className="min-w-0 space-y-6">
      <div className="space-y-4">
        <TextField
          {...field("name")}
          label={t("mcp-servers:name")}
          required
          maxLength={100}
        />
        <TextField
          {...field("description")}
          label={t("mcp-servers:descriptionLabel")}
          maxLength={500}
        />
        <div className="space-y-2">
          <label htmlFor={`${id}-type`} className="text-sm font-medium">
            {t("mcp-servers:type")}
          </label>
          <Select
            value={text.type}
            onValueChange={(type: TemplateText["type"]) =>
              setText((current) => ({ ...current, type }))
            }
          >
            <SelectTrigger id={`${id}-type`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="STDIO" disabled={!canRunCommands}>
                {t("mcp-servers:stdio")}
              </SelectItem>
              <SelectItem value="STREAMABLE_HTTP">Streamable HTTP</SelectItem>
              <SelectItem value="SSE">{t("mcp-servers:sse")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {stdio ? (
          <>
            <TextField
              {...field("command")}
              label={t("mcp-servers:command")}
              placeholder="uvx"
              required
              code
            />
            <TextField
              {...field("args")}
              label={t("mcp-servers:args")}
              help={t("templates:editor.argsHelp")}
              placeholder="mcp-grafana --org={{ORG}}"
              multiline
              code
            />
            <TextField
              {...field("env")}
              label={t("mcp-servers:env")}
              help={t("templates:editor.linesHelp")}
              placeholder={"GRAFANA_URL={{GRAFANA_URL}}\nTOKEN={{TOKEN}}"}
              multiline
              code
            />
          </>
        ) : (
          <>
            <TextField
              {...field("url")}
              label={t("mcp-servers:url")}
              placeholder="https://{{HOST}}/mcp"
              required
              code
            />
            <TextField
              {...field("bearerToken")}
              label={t("mcp-servers:bearerToken")}
              placeholder="{{TOKEN}}"
              code
            />
            <TextField
              {...field("headers")}
              label={t("mcp-servers:headers")}
              help={t("templates:editor.linesHelp")}
              placeholder="X-Api-Key={{API_KEY}}"
              multiline
              code
            />
            <TextField
              {...field("forwardHeaders")}
              label={t("mcp-servers:forwardHeaders")}
              help={t("mcp-servers:forwardHeadersHelp")}
              multiline
              code
            />
          </>
        )}
      </div>

      <section aria-labelledby={`${id}-values`} className="space-y-3">
        <h3 id={`${id}-values`} className="text-sm font-semibold">
          {t("templates:editor.valuesTitle")}
        </h3>
        {variables.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            {t("templates:editor.valuesEmpty", { example: "{{TOKEN}}" })}
          </p>
        ) : (
          <ul className="divide-y rounded-md border">
            {variables.map((variable) => (
              <VariableRow
                key={variable.name}
                id={`${id}-value-${variable.name}`}
                variable={variable}
                onChange={describe}
                note={
                  followers > 0 &&
                  !known.has(variable.name) &&
                  !variable.optional
                    ? t("templates:editor.newValue", { count: followers })
                    : null
                }
              />
            ))}
          </ul>
        )}
      </section>

      {!edited && isAdmin && (
        <CheckboxField
          id={`${id}-organisation`}
          checked={organisation}
          onChange={setOrganisation}
          label={t("templates:editor.organisation")}
          help={t(
            stdio
              ? "templates:editor.organisationStdioHelp"
              : "templates:editor.organisationHelp",
          )}
        />
      )}

      {draft && draft.servers.length > 0 && (
        <section aria-labelledby={`${id}-servers`} className="space-y-3">
          <h3 id={`${id}-servers`} className="text-sm font-semibold">
            {t("templates:editor.willFollow")}
          </h3>
          <ul className="divide-y rounded-md border text-sm">
            {draft.servers.map((server) => (
              <li
                key={server.uuid}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2.5"
              >
                <span className="font-medium">{server.name}</span>
                <span className="text-muted-foreground">
                  {server.changes.length === 0
                    ? t("templates:editor.unchanged")
                    : t("templates:editor.changes", {
                        fields: server.changes
                          .map((change) =>
                            // "args", or the name in "env.TOKEN"
                            change.includes(".")
                              ? change.slice(change.indexOf(".") + 1)
                              : t(`mcp-servers:${change}`),
                          )
                          .join(", "),
                      })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {refusal && (
        <p
          role="alert"
          className="flex items-start gap-2 text-sm text-tone-danger"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {refusal}
        </p>
      )}

      <DialogFooter className="gap-3 sm:items-center">
        {followers > 0 && (
          <p className="mr-auto text-sm text-muted-foreground">
            {t("templates:editor.appliesTo", { count: followers })}
          </p>
        )}
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common:cancel")}
        </Button>
        <Button type="submit" disabled={isSaving}>
          {t(
            isSaving
              ? "templates:editor.saving"
              : edited
                ? "templates:editor.save"
                : "templates:editor.create",
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

function VariableRow({
  id,
  variable,
  onChange,
  note,
}: {
  id: string;
  variable: TemplateVariable;
  onChange: (variable: TemplateVariable) => void;
  note: ReactNode;
}) {
  const { t } = useTranslations();
  return (
    <li>
      <fieldset className="min-w-0 space-y-3 p-4">
        <legend className="sr-only">{variable.name}</legend>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <ValueName name={variable.name} />
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <CheckboxField
              id={`${id}-secret`}
              checked={variable.secret}
              onChange={(secret) => onChange({ ...variable, secret })}
              label={t("templates:editor.secret")}
            />
            <CheckboxField
              id={`${id}-optional`}
              checked={variable.optional}
              onChange={(optional) => onChange({ ...variable, optional })}
              label={t("templates:editor.optional")}
            />
          </div>
        </div>
        <div className="space-y-2">
          <label htmlFor={id} className="text-xs text-muted-foreground">
            {t("templates:editor.valueDescription")}
          </label>
          <Input
            id={id}
            value={variable.description}
            maxLength={300}
            onChange={(event) =>
              onChange({ ...variable, description: event.target.value })
            }
          />
        </div>
        {note && <p className="text-xs text-tone-admin">{note}</p>}
      </fieldset>
    </li>
  );
}

function CheckboxField({
  id,
  checked,
  onChange,
  label,
  help,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  help?: string;
}) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
        aria-describedby={help ? `${id}-help` : undefined}
        className="mt-0.5"
      />
      <div className="space-y-1">
        <label htmlFor={id} className="block text-sm leading-5">
          {label}
        </label>
        {help && (
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {help}
          </p>
        )}
      </div>
    </div>
  );
}

function TextField({
  id,
  value,
  onChange,
  label,
  help,
  multiline,
  code,
  ...props
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  label: string;
  help?: string;
  multiline?: boolean;
  /** Not prose: no correction, fixed-width letters. */
  code?: boolean;
} & Pick<ComponentProps<"input">, "required" | "maxLength" | "placeholder">) {
  const shared = {
    ...props,
    ...(code && {
      autoCapitalize: "none",
      autoCorrect: "off",
      spellCheck: false,
      className: "font-mono",
    }),
    id,
    value,
    autoComplete: "off",
    "aria-describedby": help ? `${id}-help` : undefined,
  };
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {help && (
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {help}
        </p>
      )}
      {multiline ? (
        <Textarea
          {...shared}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input {...shared} onChange={(event) => onChange(event.target.value)} />
      )}
    </div>
  );
}
