CREATE TABLE IF NOT EXISTS auth_rate_window (
    action VARCHAR(40) NOT NULL,
    client_key VARCHAR(64) NOT NULL,
    expires_at BIGINT NOT NULL,
    hits INTEGER NOT NULL CHECK (hits > 0),
    PRIMARY KEY (action, client_key, expires_at)
);

CREATE INDEX IF NOT EXISTS ix_auth_rate_expires ON auth_rate_window (expires_at);
