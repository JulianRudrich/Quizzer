ALTER TABLE "games" ADD COLUMN "mode" text DEFAULT 'solo' NOT NULL;--> statement-breakpoint
-- Games saved before this migration: the mode is in their state.
UPDATE "games" SET "mode" = 'teams' WHERE "state"->>'mode' = 'teams';--> statement-breakpoint
CREATE INDEX "games_history_idx" ON "games" USING btree ("ended_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE status = 'finished' and recorded;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_mode_check" CHECK (mode in ('solo', 'teams'));