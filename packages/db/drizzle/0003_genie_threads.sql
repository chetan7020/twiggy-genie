CREATE TABLE "genie_threads" (
	"thread" uuid PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"handle" uuid,
	"state" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "genie_threads_handle_unique" UNIQUE("handle")
);
--> statement-breakpoint
CREATE INDEX "genie_expiry" ON "genie_threads" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "genie_subject" ON "genie_threads" USING btree ("subject");