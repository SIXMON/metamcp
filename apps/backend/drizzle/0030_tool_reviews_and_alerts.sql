CREATE TABLE "alert_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"mail" boolean DEFAULT true NOT NULL,
	"webhook_url" text,
	"kinds" text[] NOT NULL,
	"language" text
);
--> statement-breakpoint
CREATE TABLE "mcp_server_health" (
	"mcp_server_uuid" uuid PRIMARY KEY NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_error_at" timestamp with time zone,
	"last_error" text,
	"needs_auth" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sent_alerts" (
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "sent_alerts_user_id_key_pk" PRIMARY KEY("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "two_factors" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "endpoints" ADD COLUMN "enable_tool_search" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "namespace_tool_mappings" ADD COLUMN "pending_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "namespace_tool_mappings" ADD COLUMN "accepted_definition" jsonb;--> statement-breakpoint
ALTER TABLE "namespaces" ADD COLUMN "new_tools" text DEFAULT 'allow' NOT NULL;--> statement-breakpoint
ALTER TABLE "namespaces" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "annotations" jsonb;--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "missing_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "two_factor_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "alert_settings" ADD CONSTRAINT "alert_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server_health" ADD CONSTRAINT "mcp_server_health_mcp_server_uuid_mcp_servers_uuid_fk" FOREIGN KEY ("mcp_server_uuid") REFERENCES "public"."mcp_servers"("uuid") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sent_alerts" ADD CONSTRAINT "sent_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "two_factors_user_id_idx" ON "two_factors" USING btree ("user_id");--> statement-breakpoint
-- What the servers were last seen to list, so that a read-only namespace works
-- before they are listed again
UPDATE "tools" SET "annotations" = "listed"."tool" -> 'annotations'
FROM (
	SELECT "mcp_server_uuid", jsonb_array_elements("tools") AS "tool"
	FROM "mcp_server_snapshots"
	WHERE jsonb_typeof("tools") = 'array'
) AS "listed"
WHERE "tools"."mcp_server_uuid" = "listed"."mcp_server_uuid"
	AND "tools"."name" = "listed"."tool" ->> 'name'
	AND jsonb_typeof("listed"."tool" -> 'annotations') = 'object';--> statement-breakpoint
INSERT INTO "mcp_server_health" ("mcp_server_uuid", "last_success_at")
SELECT "mcp_server_uuid", "listed_at" FROM "mcp_server_snapshots";
