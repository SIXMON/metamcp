CREATE TABLE "mcp_server_templates" (
	"uuid" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"type" "mcp_server_type" NOT NULL,
	"command" text,
	"args" text[] DEFAULT '{}'::text[] NOT NULL,
	"env" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"url" text,
	"bearer_token" text,
	"headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"forward_headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD COLUMN "template_uuid" uuid;--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD COLUMN "template_values" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_server_templates" ADD CONSTRAINT "mcp_server_templates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_server_templates_user_id_idx" ON "mcp_server_templates" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD CONSTRAINT "mcp_servers_template_uuid_mcp_server_templates_uuid_fk" FOREIGN KEY ("template_uuid") REFERENCES "public"."mcp_server_templates"("uuid") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_servers_template_uuid_idx" ON "mcp_servers" USING btree ("template_uuid");