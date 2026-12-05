ALTER TABLE "rooms" ADD COLUMN "invite_expires_at" timestamp with time zone;--> statement-breakpoint
-- Existing links get one validity period from the upgrade instead of expiring at once.
UPDATE "rooms" SET "invite_expires_at" = now() + interval '24 hours' WHERE "invite_expires_at" IS NULL;
