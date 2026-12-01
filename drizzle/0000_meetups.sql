CREATE TABLE IF NOT EXISTS meetups (
    id TEXT PRIMARY KEY NOT NULL,
    host_id TEXT NOT NULL,
    request_key TEXT NOT NULL,
    title TEXT NOT NULL,
    place_id TEXT NOT NULL,
    starts_at INTEGER NOT NULL,
    duration INTEGER NOT NULL CHECK (duration BETWEEN 10 AND 180),
    capacity INTEGER NOT NULL CHECK (capacity BETWEEN 2 AND 12),
    cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
    UNIQUE (host_id, request_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS meetups_starts_at ON meetups (starts_at) WHERE cancelled = 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meetup_guests (
    meetup_id TEXT NOT NULL REFERENCES meetups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    PRIMARY KEY (meetup_id, user_id)
);
