begin;

insert into storage.buckets (id, name, public, allowed_mime_types)
values ('erp-stock-order-pdfs', 'erp-stock-order-pdfs', false, array['application/pdf'])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'erp_stock_order_pdfs_read'
  ) then
    create policy erp_stock_order_pdfs_read on storage.objects
      for select to authenticated
      using (
        bucket_id = 'erp-stock-order-pdfs'
        and exists (
          select 1 from public.erp_user_access as access
          where access.user_id = (select auth.uid())
            and access.active is true
            and (access.role = 'administrateur' or access.permissions::jsonb -> 'stock' = 'true'::jsonb)
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'erp_stock_order_pdfs_insert'
  ) then
    create policy erp_stock_order_pdfs_insert on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'erp-stock-order-pdfs'
        and exists (
          select 1 from public.erp_user_access as access
          where access.user_id = (select auth.uid())
            and access.active is true
            and (access.role = 'administrateur' or access.permissions::jsonb -> 'stock' = 'true'::jsonb)
        )
      );
  end if;
end
$$;

commit;
