-- Vinergy — Driver Google OAuth identities and partner account links (Roadmap / Feature Branch)
-- Compatible with PostgreSQL 18 and SQLite 3.8+ (verified via db/check_seed.py).
-- `app_user.user_id` remains VARCHAR(20): Google drivers receive `DRV-<12 hex>` (16 chars),
-- preserving 100% backward compatibility with all existing session, draft, and reservation tables.

CREATE TABLE IF NOT EXISTS auth_identity (
    identity_id    VARCHAR(40)  NOT NULL,
    user_id        VARCHAR(20)  NOT NULL,
    provider       VARCHAR(20)  NOT NULL,
    provider_sub   VARCHAR(128) NOT NULL,
    email          VARCHAR(255) NOT NULL,
    email_verified BOOLEAN      NOT NULL DEFAULT TRUE,
    display_name   VARCHAR(120) NOT NULL,
    avatar_url     TEXT,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_auth_identity PRIMARY KEY (identity_id),
    CONSTRAINT fk_auth_identity_user FOREIGN KEY (user_id) REFERENCES app_user (user_id),
    CONSTRAINT uq_auth_identity_provider_sub UNIQUE (provider, provider_sub),
    CONSTRAINT ck_auth_identity_provider CHECK (provider IN ('google'))
);

CREATE INDEX IF NOT EXISTS ix_auth_identity_user ON auth_identity (user_id);

CREATE TABLE IF NOT EXISTS driver_partner_link (
    link_id             VARCHAR(40)  NOT NULL,
    user_id             VARCHAR(20)  NOT NULL,
    partner_code        VARCHAR(20)  NOT NULL,
    external_driver_id  VARCHAR(64)  NOT NULL,
    partner_display     VARCHAR(120) NOT NULL,
    vehicle_plate       VARCHAR(32),
    verification_status VARCHAR(20)  NOT NULL DEFAULT 'VERIFIED',
    is_simulated        BOOLEAN      NOT NULL DEFAULT TRUE,
    linked_at           TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at          TIMESTAMPTZ,
    CONSTRAINT pk_driver_partner_link PRIMARY KEY (link_id),
    CONSTRAINT fk_driver_partner_link_user FOREIGN KEY (user_id) REFERENCES app_user (user_id),
    CONSTRAINT ck_driver_partner_code CHECK (partner_code IN ('GREENSM', 'GRAB', 'BE')),
    CONSTRAINT ck_driver_partner_status CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS ix_driver_partner_link_user ON driver_partner_link (user_id);

-- One active external driver account per partner cannot be linked to two Vinergy users simultaneously.
CREATE UNIQUE INDEX IF NOT EXISTS uq_driver_partner_active_ext
    ON driver_partner_link (partner_code, external_driver_id)
    WHERE revoked_at IS NULL;

-- One active link per (user_id, partner_code) at a time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_driver_partner_active_user
    ON driver_partner_link (user_id, partner_code)
    WHERE revoked_at IS NULL;
