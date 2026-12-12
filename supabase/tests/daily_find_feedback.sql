-- Isolated local database only. Reversible fixtures and service/ordinary role assertions.
begin;

insert into auth.users (id, email)
values ('d5010000-0000-4000-8000-000000000001', 'wi5-user-1@example.invalid'),
       ('d5010000-0000-4000-8000-000000000002', 'wi5-user-2@example.invalid');
-- The browser may never issue receipts or call the trusted RPC.
do $$
begin
  if has_function_privilege('authenticated', 'public.record_daily_find_feedback(uuid,text,text,text,text,integer)', 'execute')
    or has_function_privilege('anon', 'public.record_daily_find_feedback(uuid,text,text,text,text,integer)', 'execute')
    or has_table_privilege('authenticated', 'public.daily_find_receipts', 'insert')
    or has_table_privilege('authenticated', 'public.daily_find_feedback_events', 'select') then
    raise exception 'Feedback leaked to an ordinary role';
  end if;
end;
$$;

set local role service_role;

insert into public.daily_find_receipts (user_id, cohort, decision_id, wardrobe_revision, verdict, policy_version, example_count)
values
  ('d5010000-0000-4000-8000-000000000001', 'pilot', repeat('a',64), repeat('b',64), 'BUY', 'beta-v2', 2),
  ('d5010000-0000-4000-8000-000000000001', 'qa', repeat('a',64), repeat('b',64), 'BUY', 'beta-v2', 2),
  ('d5010000-0000-4000-8000-000000000001', 'pilot', repeat('c',64), repeat('d',64), 'RESTYLE', 'beta-v2', 1);

do $$
declare
  owner_id uuid := 'd5010000-0000-4000-8000-000000000001';
  other_id uuid := 'd5010000-0000-4000-8000-000000000002';
  buy text := repeat('a', 64);
  rev text := repeat('b', 64);
  first_write jsonb;
  replay jsonb;
  qa jsonb;
begin
  first_write := public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'decision_viewed', null);
  replay := public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'decision_viewed', null);
  qa := public.record_daily_find_feedback(owner_id, 'qa', buy, rev, 'decision_viewed', null);
  if first_write->>'status' is distinct from 'recorded' or first_write->>'eventId' is null
    or first_write is distinct from replay or first_write->>'eventId' = qa->>'eventId'
    or qa->>'status' is distinct from 'recorded' then raise exception 'Replay or QA isolation failed'; end if;
  if (select count(*) from public.daily_find_feedback_events where cohort = 'pilot' and event_type = 'decision_viewed') <> 1
    or (select count(*) from public.daily_find_feedback_events where cohort = 'qa' and event_type = 'decision_viewed') <> 1 then
    raise exception 'Duplicate or mixed cohort view';
  end if;

  if public.record_daily_find_feedback(other_id, 'pilot', buy, rev, 'helpful', null)->>'status' is distinct from 'not_found'
    or public.record_daily_find_feedback(owner_id, 'pilot', repeat('e',64), rev, 'helpful', null)->>'status' is distinct from 'not_found'
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, repeat('e',64), 'helpful', null)->>'status' is distinct from 'revision_mismatch'
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'outfit_accepted', 2)->>'status' is distinct from 'invalid_event'
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'helpful', 1)->>'status' is distinct from 'invalid_event'
    or public.record_daily_find_feedback(owner_id, 'pilot', repeat('c',64), repeat('d',64), 'purchase_intent', null)->>'status' is distinct from 'invalid_event'
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'completed_sale', null)->>'status' is distinct from 'invalid_event' then
    raise exception 'Invalid owner, revision, decision or event accepted';
  end if;

  first_write := public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'outfit_accepted', 0);
  replay := public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'outfit_accepted', 0);
  if first_write->>'status' is distinct from 'recorded' or first_write is distinct from replay
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'outfit_accepted', 1)->>'eventId' = first_write->>'eventId'
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'helpful', null)->>'status' is distinct from 'recorded'
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'not_helpful', null)->>'status' is distinct from 'conflict'
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'already_owned', null)->>'status' is distinct from 'recorded'
    or public.record_daily_find_feedback(owner_id, 'pilot', buy, rev, 'purchase_intent', null)->>'status' is distinct from 'recorded' then
    raise exception 'Event signature policy or replay failed';
  end if;
end;
$$;

reset role;
select 'Daily Find feedback rollback assertions passed' as result;
rollback;
