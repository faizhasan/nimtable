CREATE TABLE IF NOT EXISTS local_catalog (
    catalog text NOT NULL,
    namespace text NOT NULL,
    table_name text NOT NULL,
    metadata jsonb,
    refreshed_at timestamptz,
    PRIMARY KEY (catalog, namespace, table_name)
);
