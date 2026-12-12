begin;

-- Server-side registration supplies the minimal metadata needed to identify an issued decision.
create table public.daily_find_receipts (
  user_id uuid not null references public.users(id) on delete cascade,
  cohort text not null check (cohort in ('pilot', 'qa')),
  decision_id text not null check (decision_id ~ '^[0-9a-f]{64}$'),
  wardrobe_revision text not null check (wardrobe_revision ~ '^[0-9a-f]{64}$'),
  verdict text not null check (verdict in ('BUY', 'RESTYLE', 'NO_BUY', 'NEED_MORE_DATA')),
  policy_version text not null check (char_length(policy_version) between 1 and 64),
  example_count integer not null check (example_count between 0 and 12),
  created_at timestamptz not null default now(),
  primary key (user_id, cohort, decision_id),
  check (verdict <> 'BUY' or example_count >= 2),
  check (verdict <> 'RESTYLE' or example_count >= 1)
);

create table public.daily_find_feedback_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  cohort text not null,
  decision_id text not null,
  event_type text not null check (event_type in (
    'decision_viewed', 'helpful', 'not_helpful', 'already_owned', 'outfit_accepted', 'purchase_intent'
  )),
  outfit_index integer,
  event_key text generated always as (
    case event_type
      when 'helpful' then 'helpfulness'
      when 'not_helpful' then 'helpfulness'
      when 'outfit_accepted' then 'outfit_accepted:' || outfit_index::text
      else event_type
    end
  ) stored not null,
  created_at timestamptz not null default now(),
  foreign key (user_id, cohort, decision_id) references public.daily_find_receipts (user_id, cohort, decision_id) on delete cascade,
  unique (user_id, cohort, decision_id, event_key),
  check ((event_type = 'outfit_accepted' and outfit_index is not null and outfit_index between 0 and 11)
    or (event_type <> 'outfit_accepted' and outfit_index is null))
);

create index daily_find_feedback_events_cohort_created_idx
  on public.daily_find_feedback_events (cohort, created_at desc);

alter table public.daily_find_receipts enable row level security;
alter table public.daily_find_feedback_events enable row level security;
revoke all on public.daily_find_receipts, public.daily_find_feedback_events from public, anon, authenticated, service_role;
grant select, insert on public.daily_find_receipts, public.daily_find_feedback_events to service_role;

create function public.record_daily_find_feedback(
  p_user_id uuid,
  p_cohort text,
  p_decision_id text,
  p_wardrobe_revision text,
  p_event_type text,
  p_outfit_index integer
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  receipt public.daily_find_receipts%rowtype;
  existing public.daily_find_feedback_events%rowtype;
  event_slot text;
  event_id uuid;
begin
  if p_event_type is null or p_event_type not in (
    'decision_viewed', 'helpful', 'not_helpful', 'already_owned', 'outfit_accepted', 'purchase_intent'
  ) or p_cohort is null or p_cohort not in ('pilot', 'qa') then
    return jsonb_build_object('status', 'invalid_event');
  end if;

  select * into receipt from public.daily_find_receipts
  where user_id = p_user_id and cohort = p_cohort and decision_id = p_decision_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if receipt.wardrobe_revision is distinct from p_wardrobe_revision then
    return jsonb_build_object('status', 'revision_mismatch');
  end if;
  if (p_event_type in ('already_owned', 'purchase_intent') and receipt.verdict <> 'BUY')
    or (p_event_type = 'outfit_accepted' and (p_outfit_index is null or p_outfit_index < 0 or p_outfit_index >= receipt.example_count))
    or (p_event_type <> 'outfit_accepted' and p_outfit_index is not null) then
    return jsonb_build_object('status', 'invalid_event');
  end if;

  event_slot := case p_event_type
    when 'helpful' then 'helpfulness'
    when 'not_helpful' then 'helpfulness'
    when 'outfit_accepted' then 'outfit_accepted:' || p_outfit_index::text
    else p_event_type
  end;
  insert into public.daily_find_feedback_events (user_id, cohort, decision_id, event_type, outfit_index)
  values (p_user_id, p_cohort, p_decision_id, p_event_type, p_outfit_index)
  on conflict (user_id, cohort, decision_id, event_key) do nothing
  returning id into event_id;
  if event_id is not null then
    return jsonb_build_object('status', 'recorded', 'eventId', event_id);
  end if;

  -- The next READ COMMITTED statement sees the row that won a concurrent insert.
  select * into existing from public.daily_find_feedback_events
  where user_id = p_user_id and cohort = p_cohort and decision_id = p_decision_id and event_key = event_slot;
  if not found then raise exception 'Feedback retry required' using errcode = '40001'; end if;
  if existing.event_type is distinct from p_event_type then
    return jsonb_build_object('status', 'conflict');
  end if;
  return jsonb_build_object('status', 'recorded', 'eventId', existing.id);
end;
$$;

revoke all on function public.record_daily_find_feedback(uuid, text, text, text, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.record_daily_find_feedback(uuid, text, text, text, text, integer) to service_role;

comment on table public.daily_find_feedback_events is 'Daily Find behavioral events. Purchase intent is an expression of interest. Pilot metrics must filter cohort = pilot.';

commit;
