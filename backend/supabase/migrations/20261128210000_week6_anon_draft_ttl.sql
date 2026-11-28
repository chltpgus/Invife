-- 비회원(익명) 초안 보관 기간을 30일에서 7일로 줄인다(세현 결정, 2026-11-28).
-- 보관 작업(private.run_retention 계열)은 private.app_settings.anon_draft_ttl_days 를 읽으므로 코드는 그대로고,
-- 기본값과 이미 만들어진 설정 행만 바꾼다. 운영에서 값을 직접 바꿨다면(30이 아님) 그대로 둔다.
-- 값은 계속 설정이다: update private.app_settings set anon_draft_ttl_days = N where id = 1;
alter table private.app_settings alter column anon_draft_ttl_days set default 7;

update private.app_settings set anon_draft_ttl_days = 7 where id = 1 and anon_draft_ttl_days = 30;

alter table private.app_settings
  add constraint app_settings_anon_draft_ttl_days_check check (anon_draft_ttl_days >= 1);
