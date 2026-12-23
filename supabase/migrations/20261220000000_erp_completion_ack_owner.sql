begin;

alter table public.erp_completion_ack enable row level security;

drop policy if exists erp_completion_ack_read_own on public.erp_completion_ack;
create policy erp_completion_ack_read_own on public.erp_completion_ack
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists erp_completion_ack_insert_own on public.erp_completion_ack;
create policy erp_completion_ack_insert_own on public.erp_completion_ack
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists erp_completion_ack_insert_owner_required on public.erp_completion_ack;
create policy erp_completion_ack_insert_owner_required on public.erp_completion_ack
  as restrictive for insert to authenticated
  with check (user_id = (select auth.uid()));

grant select, insert on public.erp_completion_ack to authenticated;

commit;
