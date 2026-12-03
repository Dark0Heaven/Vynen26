-- Anmeldung umbenennen (Tippfehler). Gleicher Name im neuesten Turnier wird mit geändert.
create or replace function public.admin_reg_rename(p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(p_name, '')); old text;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if length(n) < 1 or length(n) > 40 then raise exception 'empty_name'; end if;
  select name into old from public.registrations where id = p_id;
  if old is null then return; end if;
  if exists (select 1 from public.registrations where lower(name) = lower(n) and id <> p_id) then raise exception 'duplicate'; end if;
  update public.registrations set name = n where id = p_id;
  update public.players set name = n
    where lower(name) = lower(old) and tournament_id = (select id from public.tournaments order by created_at desc limit 1);
end $$;
revoke execute on function public.admin_reg_rename(uuid, text) from public, anon;
grant execute on function public.admin_reg_rename(uuid, text) to authenticated;

-- Protokoll: Namensänderung mit aufnehmen
create or replace function public._audit_regs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public._audit(case when new.source = 'online' then 'Neue Online-Anmeldung: ' else 'Vor Ort angemeldet: ' end || new.name, null,
      case when auth.uid() is null then 'Online-Anmeldung' end);
  elsif tg_op = 'DELETE' then perform public._audit('Anmeldung entfernt: ' || old.name, null);
  elsif new.name <> old.name then perform public._audit('Name geändert: ' || old.name || ' → ' || new.name, null);
  elsif new.paid <> old.paid then perform public._audit(new.name || case when new.paid then ' hat bezahlt' else ': bezahlt zurückgenommen' end, null);
  end if;
  return coalesce(new, old);
end $$;
