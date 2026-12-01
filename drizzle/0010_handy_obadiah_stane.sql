ALTER TABLE "activity_feed" ADD COLUMN "series_id" text;--> statement-breakpoint
ALTER TABLE "activity_feed" ADD CONSTRAINT "activity_feed_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_activity_feed_series_id" ON "activity_feed" USING btree ("series_id");--> statement-breakpoint
UPDATE "activity_feed" AS af SET "series_id" = (
  SELECT se."series_id" FROM "series_events" AS se
  WHERE se."match_id" = af."match_id"
     OR se."tournament_id" = af."tournament_id"
     OR se."tournament_id" = (SELECT m."tournament_id" FROM "matches" AS m WHERE m."id" = af."match_id")
  LIMIT 1
) WHERE af."match_id" IS NOT NULL OR af."tournament_id" IS NOT NULL;
