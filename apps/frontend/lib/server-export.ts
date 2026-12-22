import { type McpServer, McpServerTypeEnum } from "@repo/zod-types";

const notEmpty = (value?: object | null): boolean =>
  Boolean(value && Object.keys(value).length > 0);

/** A server as the JSON import (and most MCP clients) reads it. */
export function serverToConfig(server: McpServer): Record<string, unknown> {
  const isStdio = server.type === McpServerTypeEnum.enum.STDIO;
  return {
    type: server.type,
    ...(server.description && { description: server.description }),
    ...(isStdio
      ? {
          ...(server.command && { command: server.command }),
          ...(notEmpty(server.args) && { args: server.args }),
          ...(notEmpty(server.env) && { env: server.env }),
        }
      : {
          ...(server.url && { url: server.url }),
          ...(server.bearerToken && { bearerToken: server.bearerToken }),
          ...(notEmpty(server.headers) && { headers: server.headers }),
          ...(notEmpty(server.forward_headers) && {
            forward_headers: server.forward_headers,
          }),
        }),
  };
}
