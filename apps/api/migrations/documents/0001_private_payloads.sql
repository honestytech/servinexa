CREATE TABLE servinexa_private_documents (
 document_id varchar(32) PRIMARY KEY REFERENCES customer_documents(id) ON DELETE CASCADE,
 ciphertext bytea NOT NULL CHECK(octet_length(ciphertext) BETWEEN 29 AND 5242908)
);
