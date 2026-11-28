-- 5주차: 예산 알림 발송 상태, 퍼지된 초대장의 정적 페이지 내리기, 어드민 사용량 조회.
-- 알림 채널은 아직 정하지 않았다. 여기서는 상태만 남기고 실제 발송은 서버의 Notifier 가 한다.

alter table private.budget_alerts
  add column status text not null default 'pending'
    check (status in ('pending', 'sent', 'skipped', 'failed')),
  add column notified_at timestamptz;

comment on table private.budget_alerts is
  '월 추정 비용이 spend_cap_cents 의 50·80·100% 에 닿으면 한 번씩 쌓인다. 발송은 서버 Notifier(BUDGET_ALERT_WEBHOOK, 비우면 로그만) 가 status 를 바꾼다.';

create or replace function private.pull_budget_alerts(p_limit int default 20)
returns table (
  id uuid,
  month date,
  threshold_pct int,
  estimated_cents int,
  cap_cents int
)
language sql
security definer
set search_path = public
as $$
  select a.id, a.month, a.threshold_pct, coalesce(u.estimated_cents, 0), s.spend_cap_cents
  from private.budget_alerts a
  left join private.usage_monthly u on u.month = a.month
  cross join private.app_settings s
  where a.status = 'pending' and s.id = 1
  order by a.created_at, a.threshold_pct
  limit greatest(p_limit, 1)
$$;

create or replace function private.mark_budget_alert(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_status not in ('sent', 'skipped', 'failed') then
    raise exception 'bad_status' using errcode = '23514';
  end if;
  update private.budget_alerts set status = p_status, notified_at = now() where id = p_id;
end
$$;

-- 퍼지 뒤 공개 JSON 은 404 다(purged_at). 이미 구운 /i/{slug}/ 도 같이 내리도록 재생성 큐에 넣는다.
create or replace function private.enqueue_purge_rebuilds(p_ids uuid[])
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  insert into public.static_rebuilds (invitation_id, owner_id, slug, action, revision, page_path, document_path)
  select i.id, i.owner_id, i.slug, 'unpublish', i.revision, '/i/' || i.slug || '/', '/v1/invitations/' || i.slug
  from public.invitations i
  where i.id = any (coalesce(p_ids, '{}'))
    and i.status = 'published'
    and i.purged_at is not null
    and i.slug is not null
    and not exists (
      select 1 from public.static_rebuilds r
      where r.invitation_id = i.id and r.action = 'unpublish' and r.created_at >= i.purged_at
    );
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- 어드민만. 이번 달 카운터와 상한, 이번 달 예산 알림.
create or replace function private.admin_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_month date := (date_trunc('month', (now() at time zone 'Asia/Seoul')))::date;
  v_usage private.usage_monthly%rowtype;
  v_cap int;
begin
  if not private.is_admin() then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  select * into v_usage from private.usage_monthly where month = v_month;
  select spend_cap_cents into v_cap from private.app_settings where id = 1;
  return jsonb_build_object(
    'month', to_char(v_month, 'YYYY-MM'),
    'drafts', coalesce(v_usage.drafts, 0),
    'photoBytes', coalesce(v_usage.photo_bytes, 0),
    'rsvpSubmits', coalesce(v_usage.rsvp_submits, 0),
    'estimatedCents', coalesce(v_usage.estimated_cents, 0),
    'capCents', v_cap,
    'blocked', v_cap is not null and coalesce(v_usage.estimated_cents, 0) >= v_cap,
    'alerts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'thresholdPct', a.threshold_pct,
        'status', a.status,
        'createdAt', a.created_at
      ) order by a.threshold_pct)
      from private.budget_alerts a
      where a.month = v_month
    ), '[]'::jsonb)
  );
end
$$;

revoke all on function private.pull_budget_alerts(int) from public;
revoke all on function private.mark_budget_alert(uuid, text) from public;
revoke all on function private.enqueue_purge_rebuilds(uuid[]) from public;
revoke all on function private.admin_usage() from public;

grant execute on function private.pull_budget_alerts(int) to invife_app;
grant execute on function private.mark_budget_alert(uuid, text) to invife_app;
grant execute on function private.enqueue_purge_rebuilds(uuid[]) to invife_app;
grant execute on function private.admin_usage() to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function private.pull_budget_alerts(int) to service_role;
    grant execute on function private.mark_budget_alert(uuid, text) to service_role;
    grant execute on function private.enqueue_purge_rebuilds(uuid[]) to service_role;
  end if;
end
$$;
