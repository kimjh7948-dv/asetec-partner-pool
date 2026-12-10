begin;

-- Prepare the first-login schema without enrolling staff or replacing existing login rules.
alter table public.staff add column if not exists first_login_id uuid;

create or replace function public.pp_staff_first_login_required() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.staff s
    where s.email = lower(auth.jwt()->>'email') and s.first_login_id is not null
    and s.first_login_id::text is distinct from (auth.jwt()->'app_metadata'->>'pp_staff_setup_id')
    and not exists (select 1 from public.admins a where a.email = s.email)
    and not exists (select 1 from public.viewers v where v.email = s.email)
  );
$$;
revoke all on function public.pp_staff_first_login_required() from public, anon;
grant execute on function public.pp_staff_first_login_required() to authenticated;

-- Lookup for the Edge Function. The function never returns these values to the browser.
create or replace function public.pp_staff_setup_for_email(p_email text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('setup_id', s.first_login_id, 'user_id', u.id)
  from public.staff s left join auth.users u on lower(u.email) = s.email
  where s.email = lower(p_email) and s.first_login_id is not null
    and s.first_login_id::text is distinct from (u.raw_app_meta_data->>'pp_staff_setup_id')
    and not exists (select 1 from public.admins a where a.email = s.email)
    and not exists (select 1 from public.viewers v where v.email = s.email)
  limit 1;
$$;
revoke all on function public.pp_staff_setup_for_email(text) from public, anon, authenticated;
grant execute on function public.pp_staff_setup_for_email(text) to service_role;

commit;
