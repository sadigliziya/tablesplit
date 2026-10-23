-- Test helpers (test schema only exists in the scratch database).
create schema if not exists test;
grant usage on schema test to anon, authenticated, service_role;
create or replace function test.eq(actual anyelement, expected anyelement, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'ASSERT % — expected %, got %', label, expected, actual;
  end if;
end $$;
create or replace function test.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'ASSERT % failed', label; end if;
end $$;
-- Runs SQL and asserts it raises an error whose message starts with `code`.
create or replace function test.raises(sql text, code text, label text) returns void language plpgsql as $$
begin
  execute sql;
  raise exception 'ASSERT % — expected error %, got success', label, code;
exception when others then
  if sqlerrm like 'ASSERT %' then raise; end if;
  if position(code in sqlerrm) <> 1 then
    raise exception 'ASSERT % — expected error %, got: %', label, code, sqlerrm;
  end if;
end $$;
-- Act as a Supabase role with JWT claims.
create or replace function test.act(p_role text, p_sub uuid default null) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('role', p_role, 'sub', p_sub)::text, false);
end $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner-a@example.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'staff-a@example.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner-b@example.test')
on conflict do nothing;
