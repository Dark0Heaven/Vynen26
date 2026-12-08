-- Tablet (Board-PIN) nimmt nur noch Spiele aus dem neuesten Turnier – nie ein altes, noch offenes Spiel.
create or replace function public.ref_board(p_pin text) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare bp public.board_pins; mp text; mid uuid;
begin
  if (select count(*) from public.pin_attempts where not ok and at > now() - interval '1 minute') > 30 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  select * into bp from public.board_pins where pin = p_pin for update;
  if bp.board is null then
    insert into public.pin_attempts(ok) values (false);
    return jsonb_build_object('ok', false, 'error', 'bad_pin');
  end if;
  if bp.expires_at is null then
    update public.board_pins set first_used = now(), expires_at = now() + interval '24 hours' where board = bp.board
    returning * into bp;
  end if;
  if bp.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select m.id, p.pin into mid, mp from public.matches m join public.match_pins p on p.match_id = m.id and p.active
    where m.board = bp.board and m.status in ('live', 'review')
      and m.tournament_id = (select id from public.tournaments order by created_at desc limit 1)
    order by m.updated_at desc limit 1;
  return jsonb_build_object('ok', true, 'board', bp.board, 'expires_at', bp.expires_at, 'match_pin', mp);
end $function$;
