-- Apply after the Edge Function and Vault settings are ready.
begin;

create extension if not exists pg_net;

create or replace function pp_internal.request_staffing_email_delivery() returns bigint
language plpgsql security definer set search_path = pg_catalog as $$
declare
  endpoint text;
  worker_token text;
begin
  select decrypted_secret into endpoint from vault.decrypted_secrets where name = 'pp_staffing_email_worker_url';
  select decrypted_secret into worker_token from vault.decrypted_secrets where name = 'pp_staffing_email_worker_token';
  if coalesce(endpoint, '') !~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/pp-staffing-email$'
     or length(coalesce(worker_token, '')) < 32 then
    raise exception 'Staffing email worker URL or token is missing or invalid';
  end if;
  return net.http_post(url := endpoint,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || worker_token),
    body := '{}'::jsonb, timeout_milliseconds := 95000);
end $$;
revoke all on function pp_internal.request_staffing_email_delivery() from public, anon, authenticated;

-- Run on the minute after the existing */5 in-app alert collector.
select cron.schedule('pp-staffing-email', '1-59/5 * * * *', 'select pp_internal.request_staffing_email_delivery();');

commit;
