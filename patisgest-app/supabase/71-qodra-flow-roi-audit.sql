-- Qodra Flow owner-only cloud persistence (additive migration 71; 70 is reserved).
begin;
create table if not exists public.flow_decision_audit(
 client_id uuid not null references public.clients(id) on delete cascade,
 decision_id text not null check(length(btrim(decision_id)) between 1 and 120),
 decision_date date not null default (now() at time zone 'Africa/Algiers')::date,
 source text not null check(source in ('optimizer','bottleneck','stock_f2','rescue_f3','margin_f1')),
 title text not null check(length(btrim(title)) between 1 and 180),
 impact_da numeric(14,2) not null default 0 check(impact_da between 0 and 100000000),
 realized_da numeric(14,2) check(realized_da is null or realized_da between 0 and 100000000),
 status text not null check(status in ('valide','ajuste','ignore')),
 note text check(note is null or length(note)<=240),recorded_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 primary key(client_id,decision_id));
create index if not exists idx_flow_decision_audit_client_date on public.flow_decision_audit(client_id,decision_date desc,recorded_at desc);
alter table public.flow_decision_audit enable row level security;
revoke all on public.flow_decision_audit from public, anon;
grant select, insert, update, delete on public.flow_decision_audit to authenticated;
drop policy if exists flow_decision_audit_owner_all on public.flow_decision_audit;
create policy flow_decision_audit_owner_all on public.flow_decision_audit for all using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire') with check(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire');
create table if not exists public.flow_strategy_configs(client_id uuid primary key references public.clients(id) on delete cascade,config jsonb not null default '{}'::jsonb,updated_at timestamptz not null default now());
alter table public.flow_strategy_configs enable row level security;
revoke all on public.flow_strategy_configs from public, anon;
grant select, insert, update, delete on public.flow_strategy_configs to authenticated;
drop policy if exists flow_strategy_configs_owner_all on public.flow_strategy_configs;
create policy flow_strategy_configs_owner_all on public.flow_strategy_configs for all using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire') with check(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire');
insert into public.app_schema_version(id,version) values(1,71) on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();
commit;
