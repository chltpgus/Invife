# 에이전트

화면 이름은 [docs/feature-map.md](docs/feature-map.md)를 쓴다.

고친 일은 문장으로 쌓지 말고 린트, 타입, 테스트, CI로 남긴다. PR에는 바뀐 화면의 스크린샷과 테스트·CI 결과를 붙인다.

## PR

새 PR은 최신 master에서 딴다. 아직 합쳐지지 않은 PR에 의존할 때만 그 브랜치 위에 쌓고, 그 PR이 합쳐지면 master에 리베이스한 뒤 베이스를 master로 바꾼다.

봇마다 열린 PR은 하나만 둔다. push하거나 리뷰를 요청하기 전에 master에 리베이스해 충돌이 없게 한다.

프론트 변경은 `frontend/`만 고친다. 공유 파일(docs·API 계약, CI, AGENTS.md)은 작은 PR로 따로 연다.
