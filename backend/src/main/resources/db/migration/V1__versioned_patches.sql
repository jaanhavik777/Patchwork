CREATE TABLE patchwork_user (
    username varchar(32) PRIMARY KEY,
    password_hash varchar(60) NOT NULL
);

CREATE TABLE patch (
    id uuid PRIMARY KEY,
    owner varchar(32) NOT NULL REFERENCES patchwork_user(username),
    site_id varchar(32) NOT NULL CHECK (site_id IN ('account', 'workspace')),
    active_version integer
);

CREATE TABLE patch_version (
    patch_id uuid NOT NULL REFERENCES patch(id),
    version integer NOT NULL CHECK (version > 0),
    name varchar(80) NOT NULL,
    actions text NOT NULL,
    published_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (patch_id, version)
);

ALTER TABLE patch ADD FOREIGN KEY (id, active_version) REFERENCES patch_version (patch_id, version);
