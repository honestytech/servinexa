CREATE TABLE servinexa_whatsapp_review (
  singleton boolean PRIMARY KEY CHECK (singleton),
  challenge uuid,
  actor text,
  fingerprint text,
  expires_at double precision NOT NULL DEFAULT 0,
  prepared_at double precision NOT NULL DEFAULT 0,
  outcome text CHECK (outcome IN ('accepted','rejected','unknown')),
  consumed boolean NOT NULL DEFAULT false,
  last_attempt_at double precision NOT NULL DEFAULT 0,
  attempt_day bigint NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10)
);
INSERT INTO servinexa_whatsapp_review(singleton) VALUES(true);
