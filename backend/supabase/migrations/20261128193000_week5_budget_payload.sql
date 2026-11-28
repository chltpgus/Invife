-- 예산 알림 웹훅 본문에 알림이 쌓인 시각(created_at)을 싣기 위해 pull_budget_alerts 의 반환 열을 늘린다.
-- 아직 어디에도 적용·머지되지 않은 20261128190000 의 함수를 고치지 않고 새 마이그레이션으로 바꾼다.

drop function if exists private.pull_budget_alerts(int);

create function private.pull_budget_alerts(p_limit int default 20)
returns table (
  id uuid,
  month date,
  threshold_pct int,
  estimated_cents int,
  cap_cents int,
  created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select a.id, a.month, a.threshold_pct, coalesce(u.estimated_cents, 0), s.spend_cap_cents, a.created_at
  from private.budget_alerts a
  left join private.usage_monthly u on u.month = a.month
  cross join private.app_settings s
  where a.status = 'pending' and s.id = 1
  order by a.created_at, a.threshold_pct
  limit greatest(p_limit, 1)
$$;

revoke all on function private.pull_budget_alerts(int) from public;
grant execute on function private.pull_budget_alerts(int) to invife_app;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function private.pull_budget_alerts(int) to service_role;
  end if;
end
$$;

-- 2026-11-28 제품 결정: 호스트 연락처·계좌는 자동 삭제하지 않는다. TODO 가 아니다.
comment on column private.app_settings.purge_include_host_contact is
  '2026-11-28 제품 결정: 항상 false. 호스트·혼주 전화번호는 행사 30일 뒤에도 지우지 않는다(의도). 켜려면 새 제품 결정이 먼저다.';
comment on column private.app_settings.purge_include_accounts is
  '2026-11-28 제품 결정: 항상 false. 계좌번호는 행사 30일 뒤에도 지우지 않는다(의도). 켜려면 새 제품 결정이 먼저다.';
