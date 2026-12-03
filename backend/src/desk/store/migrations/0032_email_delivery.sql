-- Плановое письмо захватывается ('sending') до SMTP. Частичный уникальный индекс защищает от двойной отправки.
-- run_id без внешнего ключа: внутридневные и заменённые прогоны удаляются (как event.run_id, 0019).
CREATE TABLE email_delivery (
    delivery_id  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    report       text NOT NULL CHECK (report IN ('flash_pnl')),
    mode         text NOT NULL CHECK (mode IN ('scheduled', 'now', 'test')),
    kind         text NOT NULL CHECK (kind IN ('report', 'notice')),
    report_date  date NOT NULL,
    run_id       bigint,
    run_label    text,
    status       text NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'skipped', 'unknown')),
    attempt      integer NOT NULL DEFAULT 1,
    retry_at     timestamptz,
    recipients   text[] NOT NULL DEFAULT '{}',
    refused      text[] NOT NULL DEFAULT '{}',
    subject      text,
    message_id   text,
    bytes        integer,
    reason       text,
    error        text,
    actor        text NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at  timestamptz
);
CREATE UNIQUE INDEX email_delivery_once ON email_delivery (report, report_date)
    WHERE mode = 'scheduled' AND status IN ('sending', 'sent', 'skipped', 'unknown');
CREATE INDEX email_delivery_recent ON email_delivery (created_at DESC);
