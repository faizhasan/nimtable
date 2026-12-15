CREATE TABLE IF NOT EXISTS local_table_history (
    catalog text NOT NULL,
    namespace text NOT NULL,
    table_name text NOT NULL,
    observed_at timestamptz NOT NULL,
    snapshot_id text NOT NULL,
    snapshot_count integer NOT NULL,
    manifest_count integer,
    PRIMARY KEY (catalog, namespace, table_name, observed_at),
    FOREIGN KEY (catalog, namespace, table_name)
        REFERENCES local_catalog ON DELETE CASCADE
);

INSERT INTO local_table_history (catalog, namespace, table_name, observed_at, snapshot_id, snapshot_count)
SELECT catalog, namespace, table_name, refreshed_at, metadata->'metadata'->>'current-snapshot-id',
       jsonb_array_length(metadata->'metadata'->'snapshots')
FROM local_catalog
WHERE refreshed_at IS NOT NULL AND metadata->'metadata'->>'current-snapshot-id' IS NOT NULL
  AND metadata->'metadata'->'snapshots' IS NOT NULL
ON CONFLICT DO NOTHING;
