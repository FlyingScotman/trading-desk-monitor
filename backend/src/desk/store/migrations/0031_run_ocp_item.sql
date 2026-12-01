-- Full contributions to each published OCP line, in their original order within each part.
CREATE TABLE IF NOT EXISTS run_ocp_item (
    run_id  bigint NOT NULL REFERENCES run ON DELETE CASCADE,
    line_no int NOT NULL,
    part    text NOT NULL,
    seq     int NOT NULL,
    ref     text,
    book_id text,
    amount  double precision NOT NULL,
    item    jsonb NOT NULL,
    PRIMARY KEY (run_id, line_no, part, seq)
);
CREATE INDEX IF NOT EXISTS idx_run_ocp_item_run_part ON run_ocp_item (run_id, part);

CREATE TRIGGER run_ocp_item_frozen BEFORE INSERT OR UPDATE ON run_ocp_item
    FOR EACH ROW EXECUTE FUNCTION desk_run_rows_frozen();
-- The run's own trigger guards a parent delete. Its FK cascade runs after the parent is gone.
CREATE TRIGGER run_ocp_item_delete_frozen BEFORE DELETE ON run_ocp_item
    FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION desk_run_rows_frozen();
CREATE TRIGGER run_ocp_item_no_truncate BEFORE TRUNCATE ON run_ocp_item
    FOR EACH STATEMENT EXECUTE FUNCTION desk_forbid_change();
