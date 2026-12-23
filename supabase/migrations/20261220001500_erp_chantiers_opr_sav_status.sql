begin;

alter table public.erp_chantiers
  drop constraint if exists erp_chantiers_statut_check,
  add constraint erp_chantiers_statut_check
    check (statut in ('actif', 'atelier', 'attente', 'en_cours', 'termine', 'archive', 'opr', 'sav'));

commit;
