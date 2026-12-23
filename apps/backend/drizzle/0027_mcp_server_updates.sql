CREATE TABLE "mcp_server_updates" (
	"mcp_server_uuid" uuid PRIMARY KEY NOT NULL,
	"policy" text DEFAULT 'notify' NOT NULL,
	"auto_level" text DEFAULT 'minor' NOT NULL,
	"skipped_version" text,
	"held_version" text,
	"registry" text,
	"package_name" text,
	"installed_version" text,
	"latest_version" text,
	"latest_published_at" timestamp with time zone,
	"assessed_version" text,
	"deprecated" text,
	"advisories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"repository_url" text,
	"attempted_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"check_error" text
);
--> statement-breakpoint
CREATE TABLE "mcp_server_version_events" (
	"uuid" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mcp_server_uuid" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"automatic" boolean DEFAULT false NOT NULL,
	"actor_name" text,
	"from_version" text,
	"to_version" text,
	"tool_diff" jsonb,
	"message" text
);
--> statement-breakpoint
ALTER TABLE "mcp_server_updates" ADD CONSTRAINT "mcp_server_updates_mcp_server_uuid_mcp_servers_uuid_fk" FOREIGN KEY ("mcp_server_uuid") REFERENCES "public"."mcp_servers"("uuid") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server_version_events" ADD CONSTRAINT "mcp_server_version_events_mcp_server_uuid_mcp_servers_uuid_fk" FOREIGN KEY ("mcp_server_uuid") REFERENCES "public"."mcp_servers"("uuid") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_server_version_events_server_idx" ON "mcp_server_version_events" USING btree ("mcp_server_uuid","created_at");