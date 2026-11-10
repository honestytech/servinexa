-- Disposable TypeScript-only fixture projection of unchanged Python/Alembic tables.
-- Never an operational migration; validated against the frozen PostgreSQL oracle.
CREATE TABLE customers(id varchar(64) PRIMARY KEY, name varchar(120) NOT NULL);
CREATE TABLE runtime_conversations (
 id varchar(64) PRIMARY KEY, tenant_id varchar(64) NOT NULL REFERENCES customers(id),
 actor_id varchar(64) NOT NULL, execution_id varchar(64) NOT NULL UNIQUE,
 definition text NOT NULL, definition_digest varchar(64) NOT NULL, capabilities text NOT NULL,
 state text NOT NULL, revision integer NOT NULL CHECK(revision >= 0),
 created_at double precision NOT NULL, updated_at double precision NOT NULL,
 UNIQUE(id,tenant_id)
);
CREATE INDEX runtime_conversation_tenant ON runtime_conversations(tenant_id);
CREATE TABLE runtime_invocations (
 id varchar(64) PRIMARY KEY, tenant_id varchar(64) NOT NULL REFERENCES customers(id),
 conversation_id varchar(64) NOT NULL, idempotency_key varchar(64) NOT NULL UNIQUE,
 request text NOT NULL, request_digest varchar(64) NOT NULL,
 status varchar(32) NOT NULL CHECK(status IN ('awaiting_authorization','awaiting_confirmation','ready','claimed','succeeded','failed','unknown')),
 attempts integer NOT NULL CHECK(attempts >= 0 AND attempts <= 1),
 claim_digest varchar(64), claimed_by varchar(64), lease_until double precision,
 confirmation_id varchar(32), authorized_by varchar(64), authorized_at double precision,
 result text, result_digest varchar(64), receipts text NOT NULL, last_error varchar(32),
 created_at double precision NOT NULL, updated_at double precision NOT NULL,
 dispatch_started_at double precision, integration_digest varchar(64),
 UNIQUE(id,tenant_id), FOREIGN KEY(conversation_id,tenant_id) REFERENCES runtime_conversations(id,tenant_id)
);
CREATE INDEX runtime_invocation_dispatch ON runtime_invocations(status,lease_until);
CREATE TABLE runtime_confirmations (
 id varchar(32) PRIMARY KEY, invocation_id varchar(64) NOT NULL, tenant_id varchar(64) NOT NULL REFERENCES customers(id),
 actor_id varchar(64) NOT NULL, request_digest varchar(64) NOT NULL,
 created_at double precision NOT NULL, expires_at double precision NOT NULL, consumed_at double precision,
 FOREIGN KEY(invocation_id,tenant_id) REFERENCES runtime_invocations(id,tenant_id)
);
CREATE TABLE runtime_turns (
 conversation_id varchar(64) NOT NULL REFERENCES runtime_conversations(id), id varchar(64) NOT NULL,
 actor_id varchar(64) NOT NULL, input_digest varchar(64) NOT NULL, outcome text NOT NULL,
 revision integer NOT NULL, created_at double precision NOT NULL, PRIMARY KEY(conversation_id,id)
);
CREATE TABLE customer_onboarding (
 customer_id varchar(64) PRIMARY KEY REFERENCES customers(id), profile text NOT NULL,
 status varchar(24) NOT NULL, revision integer NOT NULL, review_due_at double precision,
 updated_at double precision NOT NULL
);
CREATE TABLE customer_documents (
 id varchar(32) PRIMARY KEY, customer_id varchar(64) NOT NULL REFERENCES customers(id),
 category varchar(64) NOT NULL, content_type varchar(64) NOT NULL, object_key varchar(128) NOT NULL UNIQUE,
 size integer NOT NULL, sha256 varchar(64) NOT NULL, expires_at double precision,
 retention_until double precision NOT NULL, uploaded_by varchar(128) NOT NULL, created_at double precision NOT NULL
);
CREATE TABLE customer_review_events (
 id varchar(32) PRIMARY KEY, customer_id varchar(64) NOT NULL REFERENCES customers(id),
 action varchar(64) NOT NULL, actor varchar(128) NOT NULL, reason text NOT NULL, created_at double precision NOT NULL
);
CREATE TABLE customer_members (
 id varchar(32) PRIMARY KEY, customer_id varchar(64) NOT NULL REFERENCES customers(id),
 email varchar(254) NOT NULL UNIQUE, role varchar(16) NOT NULL, identity varchar(512) UNIQUE,
 token_hash varchar(64) UNIQUE, created_at double precision NOT NULL
);
INSERT INTO customers(id,name) VALUES('default','Local fixture'),('other','Other local fixture');
INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at)
 VALUES('default','{"name":"Local fixture","country":""}','draft',1,0);
