CREATE TABLE IF NOT EXISTS "media_objects" (
  "key" text PRIMARY KEY NOT NULL,
  "folder" text NOT NULL,
  "owner_user_id" text NOT NULL,
  "content_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "data" bytea NOT NULL,
  "is_private" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "media_objects_folder_owner_idx"
  ON "media_objects" ("folder", "owner_user_id");
