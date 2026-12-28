create extension if not exists pgcrypto;

create type public.member_status as enum ('pending', 'approved', 'rejected');
create type public.member_role as enum ('member', 'admin');
create type public.order_status as enum ('new', 'contacted', 'completed', 'cancelled');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  status public.member_status not null default 'pending',
  role public.member_role not null default 'member',
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '',
  category text not null default 'Produkt',
  price numeric(10, 2) not null check (price >= 0),
  image_url text,
  active boolean not null default true,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  product_id uuid not null references public.products (id),
  message_ciphertext text not null,
  message_salt text not null check (char_length(message_salt) = 24),
  message_nonce text not null check (char_length(message_nonce) = 16),
  message_signature text not null check (char_length(message_signature) = 88),
  sender_encryption_public_key text not null check (char_length(sender_encryption_public_key) = 88),
  sender_signing_public_key text not null check (char_length(sender_signing_public_key) = 88),
  price_at_request numeric(10, 2) not null check (price_at_request >= 0),
  status public.order_status not null default 'new',
  created_at timestamptz not null default now()
);

create table public.member_keys (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  encryption_public_key text not null check (char_length(encryption_public_key) = 88),
  signing_public_key text not null check (char_length(signing_public_key) = 88),
  created_at timestamptz not null default now()
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (char_length(token_hash) = 64),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references public.profiles (id)
);

alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.member_keys enable row level security;
alter table public.invitations enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin' and status = 'approved'
  );
$$;

create or replace function public.is_approved_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and status = 'approved'
  );
$$;

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_hash text;
begin
  invite_hash := lower(new.raw_user_meta_data ->> 'invite_hash');
  if invite_hash is null or char_length(invite_hash) <> 64 then
    raise exception 'Für die Registrierung ist eine Einladung erforderlich';
  end if;

  update public.invitations
  set used_at = now(), used_by = new.id
  where token_hash = invite_hash
    and used_at is null
    and used_by is null
    and expires_at > now();
  if not found then
    raise exception 'Die Einladung ist ungültig oder abgelaufen';
  end if;

  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', ''));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();

create or replace function public.set_order_price()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select price into new.price_at_request
  from public.products
  where id = new.product_id and active;
  if new.price_at_request is null then
    raise exception 'Das Produkt ist nicht verfügbar';
  end if;
  return new;
end;
$$;

create trigger set_order_price_before_insert
  before insert on public.orders
  for each row execute procedure public.set_order_price();

create policy "Mitglieder lesen eigenes Profil, Admins lesen alle Profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy "Admins können Mitglieder freigeben"
  on public.profiles for update to authenticated
  using ((select public.is_admin()))
  with check (role = 'member' and status in ('pending', 'approved', 'rejected'));

create policy "Freigegebene Mitglieder lesen aktive Produkte"
  on public.products for select to authenticated
  using (((select public.is_approved_member()) and active) or (select public.is_admin()));

create policy "Admins können Produkte hinzufügen"
  on public.products for insert to authenticated
  with check ((select public.is_admin()) and created_by = (select auth.uid()));

create policy "Admins können Produkte aktualisieren"
  on public.products for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Admins können Produkte löschen"
  on public.products for delete to authenticated
  using ((select public.is_admin()));

create policy "Mitglieder können eigene Anfragen erstellen"
  on public.orders for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.is_approved_member())
    and exists (
      select 1
      from public.products p
      join public.member_keys recipient_key on recipient_key.user_id = p.created_by
      where p.id = orders.product_id and p.active
    )
    and exists (
      select 1
      from public.member_keys sender_key
      where sender_key.user_id = (select auth.uid())
        and sender_key.encryption_public_key = orders.sender_encryption_public_key
        and sender_key.signing_public_key = orders.sender_signing_public_key
    )
  );

create policy "Mitglieder lesen eigene Anfragen, Admins lesen alle Anfragen"
  on public.orders for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Admins können Anfragen aktualisieren"
  on public.orders for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Admins verwalten Einladungen"
  on public.invitations for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()) and created_by = (select auth.uid()));

create policy "Freigegebene Mitglieder lesen öffentliche Schlüssel"
  on public.member_keys for select to authenticated
  using ((select public.is_approved_member()));

create policy "Freigegebene Mitglieder veröffentlichen eigenen öffentlichen Schlüssel"
  on public.member_keys for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_approved_member()));

revoke update on public.profiles from authenticated;
grant update (status) on public.profiles to authenticated;
grant select, insert on public.profiles to authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant select, update on public.orders to authenticated;
grant select, insert on public.member_keys to authenticated;
grant select, insert, delete on public.invitations to authenticated;
revoke insert on public.orders from authenticated;
grant insert (user_id, product_id, message_ciphertext, message_salt, message_nonce, message_signature, sender_encryption_public_key, sender_signing_public_key) on public.orders to authenticated;

-- Nach der Registrierung das Konto einmalig im Supabase SQL Editor zum Admin machen:
-- update public.profiles set role = 'admin', status = 'approved'
-- where id = (select id from auth.users where email = 'YOUR_EMAIL');
