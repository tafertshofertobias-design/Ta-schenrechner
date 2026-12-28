begin;

truncate table public.orders;
alter table public.orders drop column message;
alter table public.orders
  add column message_ciphertext text not null,
  add column message_salt text not null check (char_length(message_salt) = 24),
  add column message_nonce text not null check (char_length(message_nonce) = 16),
  add column message_signature text not null check (char_length(message_signature) = 88),
  add column sender_encryption_public_key text not null check (char_length(sender_encryption_public_key) = 88),
  add column sender_signing_public_key text not null check (char_length(sender_signing_public_key) = 88);

create table public.member_keys (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  encryption_public_key text not null check (char_length(encryption_public_key) = 88),
  signing_public_key text not null check (char_length(signing_public_key) = 88),
  created_at timestamptz not null default now()
);

alter table public.member_keys enable row level security;

drop policy if exists "Mitglieder können eigene Anfragen erstellen" on public.orders;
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

create policy "Freigegebene Mitglieder lesen öffentliche Schlüssel"
  on public.member_keys for select to authenticated
  using ((select public.is_approved_member()));

create policy "Freigegebene Mitglieder veröffentlichen eigenen öffentlichen Schlüssel"
  on public.member_keys for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_approved_member()));

grant select, insert on public.member_keys to authenticated;
revoke insert on public.orders from authenticated;
grant insert (user_id, product_id, message_ciphertext, message_salt, message_nonce, message_signature, sender_encryption_public_key, sender_signing_public_key) on public.orders to authenticated;

commit;
