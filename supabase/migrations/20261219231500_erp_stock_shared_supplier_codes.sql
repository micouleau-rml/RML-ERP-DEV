begin;

alter table public.erp_stock_products
  drop constraint if exists erp_stock_product_supplier_sku;
drop index if exists public.erp_stock_product_supplier_sku;

create unique index if not exists erp_stock_product_supplier_sku_designation
  on public.erp_stock_products (supplier, sku, lower(btrim(name)))
  where sku is not null and name is not null;

commit;
