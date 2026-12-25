import {
  type GetToolUsageRequest,
  type GetToolUsageResponse,
  type UnusedTools,
  USAGE_PERIODS,
} from "@repo/zod-types";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  isNull,
  lt,
  sql,
} from "drizzle-orm";

import { db } from "../index";
import {
  endpointsTable,
  mcpRequestAuditLogsTable as calls,
  mcpServersTable,
  namespaceServerMappingsTable,
  namespacesTable,
  namespaceToolMappingsTable,
  toolsTable,
} from "../schema";
import { type AccessibleFilter, accessibleWhere } from "./access-filter";
import { visibleCalls } from "./mcp-request-audit-logs.repo";

/** Clients may call names that do not exist: the list has to end somewhere. */
const MAX_TOOLS = 500;
const CHARACTERS_PER_TOKEN = 4;

const errors = sql<number>`count(*) filter (where ${calls.status} = 'ERROR')`;
const percentile = (fraction: number) =>
  sql<
    number | null
  >`percentile_cont(${fraction}) within group (order by ${calls.duration_ms})`;
const counts = {
  calls: count(),
  errors: errors.mapWith(Number),
  medianMs: percentile(0.5),
  p95Ms: percentile(0.95),
};
/** Without the server's prefix, which changes when the server is renamed. */
const toolName = sql<string>`regexp_replace(${calls.tool_name}, '^.*?__', '')`;

type Conditions = ReturnType<typeof visibleCalls>;

const isUnknownTimeZone = (error: unknown): boolean => {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  return (cause as { code?: string } | undefined)?.code === "22023";
};

/** What the recorded calls say about the tools. */
export class ToolUsageRepository {
  async get(
    input: GetToolUsageRequest,
    scope: { userId: string; everyone: boolean; namespaces: AccessibleFilter },
  ): Promise<GetToolUsageResponse> {
    const visible = visibleCalls(scope.userId, scope.everyone);
    const conditions = input.namespaceUuid
      ? [...visible, eq(calls.namespace_uuid, input.namespaceUuid)]
      : visible;

    const series = await this.series(input, conditions);
    // The database always returns every bucket of the period, even empty
    const from = series[0].start;
    const since = [...conditions, gte(calls.created_at, from)];
    const before = new Date(2 * from.getTime() - Date.now());

    const [summary, previous, tools, unused, namespaces, recordedSince] =
      await Promise.all([
        this.summary(since),
        this.summary([
          ...conditions,
          gte(calls.created_at, before),
          lt(calls.created_at, from),
        ]),
        this.tools(since),
        this.unused(input, since, scope.namespaces),
        this.namespaces(visible),
        this.recordedSince(visible),
      ]);

    return {
      everyone: scope.everyone,
      recordedSince,
      summary,
      previous: recordedSince && recordedSince <= before ? previous : null,
      series,
      tools,
      unused,
      namespaces,
    };
  }

  /** Calls per hour or day, the empty ones included. */
  private async series(
    { period, timeZone = "UTC" }: GetToolUsageRequest,
    conditions: Conditions,
  ): Promise<GetToolUsageResponse["series"]> {
    const { bucket, buckets } = USAGE_PERIODS[period];
    // An hour that a clock change repeats would be counted once
    const zone = bucket === "hour" ? "UTC" : timeZone;
    const step = sql.raw(`interval '1 ${bucket}'`);
    const unit = sql.raw(`'${bucket}'`);
    const query = (zone: string) => sql`
      with "buckets" as (
        select generate_series(
          date_trunc(${unit}, now() at time zone ${zone}) - ${buckets - 1} * ${step},
          date_trunc(${unit}, now() at time zone ${zone}),
          ${step}
        ) as "start"
      )
      select
        extract(epoch from "start" at time zone ${zone}) * 1000 as "start",
        count(${calls.uuid}) as "calls",
        count(${calls.uuid}) filter (where ${calls.status} = 'ERROR') as "errors"
      from "buckets"
      left join ${calls} on ${and(
        sql`${calls.created_at} >= "start" at time zone ${zone}`,
        sql`${calls.created_at} < ("start" + ${step}) at time zone ${zone}`,
        ...conditions,
      )}
      group by "buckets"."start"
      order by "buckets"."start"`;

    const { rows } = await db.execute(query(zone)).catch((error: unknown) => {
      // A zone the browser knows and the database does not
      if (!isUnknownTimeZone(error)) throw error;
      return db.execute(query("UTC"));
    });
    return rows.map((row) => ({
      start: new Date(Number(row.start)),
      calls: Number(row.calls),
      errors: Number(row.errors),
    }));
  }

  private async summary(
    conditions: Conditions,
  ): Promise<GetToolUsageResponse["summary"]> {
    const [row] = await db
      .select(counts)
      .from(calls)
      .where(and(...conditions));
    // Without a GROUP BY, there is always one row
    return row;
  }

  private async tools(
    conditions: Conditions,
  ): Promise<GetToolUsageResponse["tools"]> {
    const serverName = sql<
      string | null
    >`coalesce(${mcpServersTable.name}, ${calls.mcp_server_name})`;
    return db
      .select({
        ...counts,
        serverUuid: calls.mcp_server_uuid,
        serverName,
        toolName,
        lastCalledAt: sql`max(${calls.created_at})`.mapWith(calls.created_at),
      })
      .from(calls)
      .leftJoin(
        mcpServersTable,
        eq(mcpServersTable.uuid, calls.mcp_server_uuid),
      )
      .where(and(...conditions))
      .groupBy(calls.mcp_server_uuid, serverName, toolName)
      .orderBy(desc(count()), asc(toolName))
      .limit(MAX_TOOLS);
  }

  /**
   * The tools MCP clients are offered and none called: each definition takes
   * room in the context of the model, used or not. A namespace without an
   * endpoint offers nothing to anyone.
   */
  private async unused(
    input: GetToolUsageRequest,
    conditions: Conditions,
    namespaces: AccessibleFilter,
  ): Promise<UnusedTools[]> {
    const mapping = namespaceToolMappingsTable;
    const [offered, called] = await Promise.all([
      db
        .select({
          namespaceUuid: namespacesTable.uuid,
          namespaceName: namespacesTable.name,
          serverUuid: mcpServersTable.uuid,
          serverName: mcpServersTable.name,
          toolName: toolsTable.name,
          overrideName: mapping.override_name,
          size: sql`length(${toolsTable.name})
            + length(${toolsTable.toolSchema}::text)
            + coalesce(length(coalesce(${mapping.override_description}, ${toolsTable.description})), 0)`.mapWith(
            Number,
          ),
        })
        .from(mapping)
        .innerJoin(toolsTable, eq(toolsTable.uuid, mapping.tool_uuid))
        .innerJoin(
          mcpServersTable,
          eq(mcpServersTable.uuid, mapping.mcp_server_uuid),
        )
        .innerJoin(
          namespacesTable,
          eq(namespacesTable.uuid, mapping.namespace_uuid),
        )
        .innerJoin(
          namespaceServerMappingsTable,
          and(
            eq(
              namespaceServerMappingsTable.namespace_uuid,
              mapping.namespace_uuid,
            ),
            eq(
              namespaceServerMappingsTable.mcp_server_uuid,
              mapping.mcp_server_uuid,
            ),
            eq(namespaceServerMappingsTable.status, "ACTIVE"),
          ),
        )
        .where(
          and(
            eq(mapping.status, "ACTIVE"),
            isNull(toolsTable.missing_since),
            accessibleWhere(
              namespaces,
              namespacesTable.user_id,
              namespacesTable.uuid,
            ),
            input.namespaceUuid
              ? eq(namespacesTable.uuid, input.namespaceUuid)
              : undefined,
            exists(
              db
                .select({ uuid: endpointsTable.uuid })
                .from(endpointsTable)
                .where(eq(endpointsTable.namespace_uuid, namespacesTable.uuid)),
            ),
          ),
        )
        .orderBy(asc(mcpServersTable.name), asc(toolsTable.name)),
      db
        .selectDistinct({
          namespaceUuid: calls.namespace_uuid,
          serverUuid: calls.mcp_server_uuid,
          toolName,
        })
        .from(calls)
        .where(and(...conditions)),
    ]);

    const key = (...parts: (string | null)[]) => parts.join("/");
    const used = new Set(
      called.map((call) =>
        key(call.namespaceUuid, call.serverUuid, call.toolName),
      ),
    );
    const result = new Map<string, UnusedTools>();
    for (const tool of offered) {
      const { namespaceUuid, namespaceName, serverUuid } = tool;
      let namespace = result.get(namespaceUuid);
      if (!namespace) {
        namespace = { namespaceUuid, namespaceName, toolCount: 0, tools: [] };
        result.set(namespaceUuid, namespace);
      }
      namespace.toolCount += 1;
      const names = [tool.toolName, tool.overrideName?.trim()];
      if (
        names.some(
          (name) => name && used.has(key(namespaceUuid, serverUuid, name)),
        )
      ) {
        continue;
      }
      namespace.tools.push({
        serverUuid,
        serverName: tool.serverName,
        toolName: tool.toolName,
        tokens: Math.ceil(tool.size / CHARACTERS_PER_TOKEN),
      });
    }
    const tokens = ({ tools }: UnusedTools) =>
      tools.reduce((total, tool) => total + tool.tokens, 0);
    return [...result.values()]
      .filter(({ tools }) => tools.length > 0)
      .sort((a, b) => tokens(b) - tokens(a));
  }

  private async namespaces(
    conditions: Conditions,
  ): Promise<GetToolUsageResponse["namespaces"]> {
    return db
      .select({ uuid: namespacesTable.uuid, name: namespacesTable.name })
      .from(namespacesTable)
      .where(
        exists(
          db
            .select({ uuid: calls.uuid })
            .from(calls)
            .where(
              and(
                eq(calls.namespace_uuid, namespacesTable.uuid),
                ...conditions,
              ),
            ),
        ),
      )
      .orderBy(asc(namespacesTable.name));
  }

  private async recordedSince(conditions: Conditions): Promise<Date | null> {
    const [first] = await db
      .select({ at: calls.created_at })
      .from(calls)
      .where(and(...conditions))
      .orderBy(asc(calls.created_at))
      .limit(1);
    return first?.at ?? null;
  }
}

export const toolUsageRepository = new ToolUsageRepository();
