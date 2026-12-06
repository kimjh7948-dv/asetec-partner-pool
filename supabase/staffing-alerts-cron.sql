-- Apply after staffing-alerts.sql with the database owner.
begin;

create extension if not exists pg_cron;
select cron.schedule('pp-staffing-alerts', '*/5 * * * *', 'select pp_internal.collect_staffing_alerts();');
select pp_internal.collect_staffing_alerts();

commit;
