-- =====================================================================
-- 3D 오목 온라인 (Supabase)
-- Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 Run 하세요.
-- 여러 번 실행해도 괜찮게 만들었어요 (기존 방 데이터는 지워져요).
--
-- 구조
--   rooms 테이블      : 방 하나 = 한 줄. 브라우저는 읽기만 가능
--   omok_* 함수       : 방 만들기, 입장, 착수 등. 모든 검증은 여기서 함
--   realtime.send()   : 방이 바뀌면 'omok:room:코드' 채널로 상태를 보냄
--   realtime 정책     : 브라우저는 omok 채널 듣기 + 접속표시(presence)만 가능
--
-- 색: 1 = 흑, 2 = 백.  칸 번호: x + 7 * (z + 7 * y)  (board.js와 같음)
-- =====================================================================

drop table if exists public.rooms cascade;

create table public.rooms (
  code       text primary key check (code ~ '^[A-Z2-9]{4}$'),
  name       text not null,
  seat0      uuid,                 -- 자리 0 (방장)
  seat1      uuid,                 -- 자리 1
  name0      text,
  name1      text,
  color0     smallint not null default 0,
  color1     smallint not null default 0,
  status     text not null default 'waiting' check (status in ('waiting', 'playing', 'over')),
  history    smallint[] not null default '{}',  -- 둔 순서대로 칸 번호
  winner     smallint not null default 0,
  forfeit    boolean not null default false,    -- 상대가 나가서 이긴 경우
  undo_by    smallint not null default 0,       -- 무르기 요청한 색 (0 = 없음)
  rematch    smallint[] not null default '{}',  -- 재대결에 동의한 색
  seen0      timestamptz,                       -- 마지막 신호 (오래된 방 정리용)
  seen1      timestamptz,
  updated_at timestamptz not null default now()
);

-- 브라우저는 읽기만. 쓰기는 아래 함수(security definer)로만
alter table public.rooms enable row level security;
revoke all on public.rooms from anon, authenticated;
grant select on public.rooms to authenticated;
create policy "로그인한 사용자는 방을 볼 수 있음" on public.rooms
  for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- 내부 도우미
-- ---------------------------------------------------------------------

-- 방금 둔 칸(p_idx)에서 13방향으로 같은 색이 5개 이상 이어졌는지
create or replace function public.omok_wins(p_hist smallint[], p_idx int)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  cells smallint[] := array_fill(0::smallint, array[343]);
  i int; color smallint;
  x int; y int; z int; dx int; dy int; dz int; s int; k int; n int;
  nx int; ny int; nz int;
begin
  for i in 1 .. coalesce(array_length(p_hist, 1), 0) loop
    cells[p_hist[i] + 1] := case when i % 2 = 1 then 1 else 2 end;
  end loop;
  color := cells[p_idx + 1];
  if color = 0 then return false; end if;
  x := p_idx % 7; z := (p_idx / 7) % 7; y := p_idx / 49;

  for dx in -1 .. 1 loop for dy in -1 .. 1 loop for dz in -1 .. 1 loop
    -- 서로 반대 방향은 한 번만 (첫 0 아닌 값이 양수인 것만) -> 13방향
    continue when not (dx > 0 or (dx = 0 and dy > 0) or (dx = 0 and dy = 0 and dz > 0));
    n := 1;
    foreach s in array array[1, -1] loop
      k := 1;
      loop
        nx := x + dx * s * k; ny := y + dy * s * k; nz := z + dz * s * k;
        exit when nx < 0 or ny < 0 or nz < 0 or nx > 6 or ny > 6 or nz > 6;
        exit when cells[nx + 7 * (nz + 7 * ny) + 1] <> color;
        n := n + 1; k := k + 1;
      end loop;
    end loop;
    if n >= 5 then return true; end if;
  end loop; end loop; end loop;
  return false;
end $$;

-- 이름 정리: 공백 정리, 12자 제한, 비면 손님
create or replace function public.omok_clean_name(p_name text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(left(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), 12), ''), '손님');
$$;

-- 방 상태를 방 채널로, 목록 변경 알림을 로비 채널로 보냄
create or replace function public.omok_notify(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms;
begin
  select * into r from public.rooms where code = p_code;
  if found then
    perform realtime.send(to_jsonb(r), 'state', 'omok:room:' || p_code, true);
  else
    perform realtime.send(jsonb_build_object('code', p_code), 'closed', 'omok:room:' || p_code, true);
  end if;
  perform realtime.send('{}'::jsonb, 'rooms', 'omok:lobby', true);
end $$;

-- 게임 시작: 판 초기화 + 흑백 랜덤
create or replace function public.omok_start(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare c smallint := case when random() < 0.5 then 1 else 2 end;
begin
  update public.rooms set
    status = 'playing', history = '{}', winner = 0, forfeit = false,
    undo_by = 0, rematch = '{}', color0 = c, color1 = 3 - c, updated_at = now()
  where code = p_code;
end $$;

-- 자리 비우기. 게임 중이었으면 남은 사람 승리. 아무도 없으면 방 삭제
create or replace function public.omok_vacate(p_code text, p_seat int)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms; other_color smallint;
begin
  select * into r from public.rooms where code = p_code for update;
  if not found then return; end if;
  other_color := case when p_seat = 0 then r.color1 else r.color0 end;

  if p_seat = 0 then
    update public.rooms set seat0 = null, name0 = null, seen0 = null where code = p_code;
  else
    update public.rooms set seat1 = null, name1 = null, seen1 = null where code = p_code;
  end if;

  update public.rooms set
    undo_by = 0, rematch = '{}', updated_at = now(),
    status  = case when status = 'playing' then 'over' else status end,
    winner  = case when status = 'playing' then other_color else winner end,
    forfeit = case when status = 'playing' then true else forfeit end
  where code = p_code;

  delete from public.rooms where code = p_code and seat0 is null and seat1 is null;
end $$;

-- 60초 넘게 신호가 없는 방 정리
create or replace function public.omok_cleanup()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.rooms
  where greatest(coalesce(seen0, '-infinity'), coalesce(seen1, '-infinity')) < now() - interval '60 seconds';
end $$;

-- 호출한 사람의 자리 (0, 1, 없으면 -1)
create or replace function public.omok_my_seat(r public.rooms)
returns int language sql stable set search_path = '' as $$
  select case when r.seat0 = auth.uid() then 0 when r.seat1 = auth.uid() then 1 else -1 end;
$$;

-- ---------------------------------------------------------------------
-- 브라우저가 부르는 함수 (supabase.rpc)
-- ---------------------------------------------------------------------

create or replace function public.omok_list_rooms()
returns table (code text, name text, players int, status text)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.omok_cleanup();
  return query
    select r.code, r.name, ((r.seat0 is not null)::int + (r.seat1 is not null)::int), r.status
    from public.rooms r order by r.updated_at desc limit 50;
end $$;

create or replace function public.omok_create_room(p_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  nm text := public.omok_clean_name(p_name);
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  new_code text;
begin
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  perform public.omok_cleanup();
  loop
    new_code := '';
    for i in 1 .. 4 loop
      new_code := new_code || substr(chars, 1 + floor(random() * length(chars))::int, 1);
    end loop;
    exit when not exists (select 1 from public.rooms where code = new_code);
  end loop;
  insert into public.rooms (code, name, seat0, name0, seen0)
  values (new_code, nm || '의 방', uid, nm, now());
  perform public.omok_notify(new_code);
  return new_code;
end $$;

-- 반환: 'player' 또는 'spectator'
create or replace function public.omok_join_room(p_code text, p_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  c text := upper(btrim(coalesce(p_code, '')));
  nm text := public.omok_clean_name(p_name);
  r public.rooms;
  role text := 'spectator';
begin
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  select * into r from public.rooms where code = c for update;
  if not found then raise exception '% 방이 없어요. 코드를 다시 확인해 주세요.', c; end if;

  if public.omok_my_seat(r) >= 0 then
    role := 'player';
  elsif r.seat0 is null then
    update public.rooms set seat0 = uid, name0 = nm, seen0 = now() where code = c;
    role := 'player';
  elsif r.seat1 is null then
    update public.rooms set seat1 = uid, name1 = nm, seen1 = now() where code = c;
    role := 'player';
  end if;

  select * into r from public.rooms where code = c;
  if role = 'player' and r.seat0 is not null and r.seat1 is not null and r.status <> 'playing' then
    perform public.omok_start(c);
  end if;
  perform public.omok_notify(c);
  return role;
end $$;

create or replace function public.omok_leave_room(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms; s int;
begin
  select * into r from public.rooms where code = p_code;
  if not found then return; end if;
  s := public.omok_my_seat(r);
  if s < 0 then return; end if; -- 관전자는 DB에 기록이 없으니 할 일 없음
  perform public.omok_vacate(p_code, s);
  perform public.omok_notify(p_code);
end $$;

-- 상대의 접속표시(presence)가 사라졌다고 알림 -> 상대 자리를 비우고, 게임 중이면 내가 승리
-- (presence는 브라우저가 판단하는 값이라 이 함수만은 브라우저를 믿는 방식이에요)
create or replace function public.omok_opponent_left(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms; s int;
begin
  select * into r from public.rooms where code = p_code;
  if not found then return; end if;
  s := public.omok_my_seat(r);
  if s < 0 then return; end if;
  if (s = 0 and r.seat1 is null) or (s = 1 and r.seat0 is null) then return; end if;
  perform public.omok_vacate(p_code, 1 - s);
  perform public.omok_notify(p_code);
end $$;

create or replace function public.omok_move(p_code text, p_x int, p_y int, p_z int)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms; s int; my_color smallint; turn smallint; len int; idx int;
begin
  if p_x not between 0 and 6 or p_y not between 0 and 6 or p_z not between 0 and 6 then
    raise exception '판 밖이에요.';
  end if;
  select * into r from public.rooms where code = p_code for update;
  if not found then raise exception '방이 없어요.'; end if;
  s := public.omok_my_seat(r);
  if s < 0 or r.status <> 'playing' then raise exception '지금은 둘 수 없어요.'; end if;
  if r.undo_by <> 0 then raise exception '무르기 요청에 대한 답을 기다리는 중이에요.'; end if;

  my_color := case when s = 0 then r.color0 else r.color1 end;
  len := coalesce(array_length(r.history, 1), 0);
  turn := case when len % 2 = 0 then 1 else 2 end;
  if my_color <> turn then raise exception '아직 내 차례가 아니에요.'; end if;

  idx := p_x + 7 * (p_z + 7 * p_y);
  if idx = any(r.history) then raise exception '거기에는 둘 수 없어요.'; end if;

  r.history := r.history || idx::smallint;
  if public.omok_wins(r.history, idx) then
    update public.rooms set history = r.history, status = 'over', winner = turn, updated_at = now() where code = p_code;
  elsif len + 1 = 343 then
    update public.rooms set history = r.history, status = 'over', winner = 0, updated_at = now() where code = p_code;
  else
    update public.rooms set history = r.history, updated_at = now() where code = p_code;
  end if;
  perform public.omok_notify(p_code);
end $$;

create or replace function public.omok_request_undo(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms; s int; my_color smallint; len int;
begin
  select * into r from public.rooms where code = p_code for update;
  if not found then raise exception '방이 없어요.'; end if;
  s := public.omok_my_seat(r);
  if s < 0 or r.status <> 'playing' or r.undo_by <> 0 then raise exception '지금은 무르기를 요청할 수 없어요.'; end if;
  my_color := case when s = 0 then r.color0 else r.color1 end;
  len := coalesce(array_length(r.history, 1), 0);
  if len < (case when my_color = 1 then 1 else 2 end) then raise exception '아직 무를 수가 없어요.'; end if;
  update public.rooms set undo_by = my_color, updated_at = now() where code = p_code;
  perform public.omok_notify(p_code);
end $$;

create or replace function public.omok_answer_undo(p_code text, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms; s int; my_color smallint; h smallint[]; len int;
begin
  select * into r from public.rooms where code = p_code for update;
  if not found then raise exception '방이 없어요.'; end if;
  s := public.omok_my_seat(r);
  my_color := case when s = 0 then r.color0 when s = 1 then r.color1 else 0 end;
  if s < 0 or r.undo_by = 0 or r.undo_by = my_color then raise exception '답할 무르기 요청이 없어요.'; end if;

  if p_accept then
    -- 요청한 사람의 마지막 수까지 되돌림 -> 다시 그 사람 차례
    h := r.history;
    h := h[1 : coalesce(array_length(h, 1), 0) - 1];
    loop
      len := coalesce(array_length(h, 1), 0);
      exit when len = 0 or (case when len % 2 = 0 then 1 else 2 end) = r.undo_by;
      h := h[1 : len - 1];
    end loop;
    update public.rooms set history = h, undo_by = 0, updated_at = now() where code = p_code;
  else
    update public.rooms set undo_by = 0, updated_at = now() where code = p_code;
  end if;
  perform realtime.send(jsonb_build_object('accepted', p_accept), 'undo_answer', 'omok:room:' || p_code, true);
  perform public.omok_notify(p_code);
end $$;

create or replace function public.omok_rematch(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms; s int; my_color smallint;
begin
  select * into r from public.rooms where code = p_code for update;
  if not found then raise exception '방이 없어요.'; end if;
  s := public.omok_my_seat(r);
  if s < 0 or r.status <> 'over' or r.seat0 is null or r.seat1 is null then
    raise exception '지금은 재대결을 할 수 없어요.';
  end if;
  my_color := case when s = 0 then r.color0 else r.color1 end;
  if not (my_color = any(r.rematch)) then
    r.rematch := r.rematch || my_color;
    update public.rooms set rematch = r.rematch, updated_at = now() where code = p_code;
  end if;
  if cardinality(r.rematch) >= 2 then perform public.omok_start(p_code); end if;
  perform public.omok_notify(p_code);
end $$;

-- 방에 있는 동안 20초마다 호출 (오래된 방 정리 기준)
create or replace function public.omok_heartbeat(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.rooms set seen0 = now() where code = p_code and seat0 = auth.uid();
  update public.rooms set seen1 = now() where code = p_code and seat1 = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- 함수 권한: 로그인한(익명 포함) 사용자만, 공개 함수만 호출 가능
-- ---------------------------------------------------------------------
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'omok\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

grant execute on function
  public.omok_list_rooms(),
  public.omok_create_room(text),
  public.omok_join_room(text, text),
  public.omok_leave_room(text),
  public.omok_opponent_left(text),
  public.omok_move(text, int, int, int),
  public.omok_request_undo(text),
  public.omok_answer_undo(text, boolean),
  public.omok_rematch(text),
  public.omok_heartbeat(text)
to authenticated;

-- ---------------------------------------------------------------------
-- Realtime 권한 (private 채널)
--   듣기: omok: 로 시작하는 채널의 broadcast, presence
--   보내기: 방 채널의 presence만 (방 상태는 DB만 보낼 수 있음)
-- ---------------------------------------------------------------------
drop policy if exists "omok 채널 듣기" on realtime.messages;
drop policy if exists "omok 접속표시 보내기" on realtime.messages;

create policy "omok 채널 듣기" on realtime.messages
  for select to authenticated
  using (
    (select realtime.topic()) like 'omok:%'
    and realtime.messages.extension in ('broadcast', 'presence')
  );

create policy "omok 접속표시 보내기" on realtime.messages
  for insert to authenticated
  with check (
    (select realtime.topic()) like 'omok:room:%'
    and realtime.messages.extension = 'presence'
  );
