-- LeakGrep payments (run once in Supabase SQL editor).
-- Test payments: provider='paystack_test', status='test_success' — never revenue.
create table if not exists public.leakgrep_payments (
  id uuid primary key default gen_random_uuid(),
  reference text unique not null,
  plan text not null check (plan in ('business','agency')),
  site text, email text,
  amount_kobo bigint not null, currency text not null default 'NGN',
  provider text not null default 'paystack',
  status text not null default 'success',
  raw jsonb, created_at timestamptz not null default now()
);
alter table public.leakgrep_payments enable row level security;
-- No public policies: service-role (server) access only.
