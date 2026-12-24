# 05_TROUBLESHOOTING.md

# 장애 대응과 문제 해결 기록

1장은 운영 중 증상에서 원인과 조치를 찾는 표, 2장은 개발 중 실제로 겪은 문제와 해결 기록이다.
로그는 `logs/app.log.<실행 파일 이름>`(오류만 `logs/err.log.<...>`)에 남는다. 실행 파일 이름은 `api`, `worker`, `admin`, `migrate`, `upgrade`, `apikey`, `adminctl` 중 하나다. 여러 인스턴스면 뒤에 인스턴스 번호가 붙는다(예: `logs/app.log.api.1`). 경로는 `config/log4js.json`의 `filename`이다. 요청 하나는 응답 헤더 `x-request-id` 값으로 두 줄(`-->` 요청, `<--` 응답)을 찾는다.

---

# 1. 운영 장애 대응

## 1.1 기동·배포

| 증상 (로그) | 원인 | 조치 |
|---|---|---|
| `실행 중인 인스턴스가 있어 migrate를 거부합니다` | 최근 30초 안에 하트비트가 있는 인스턴스가 있다 | 출력된 인스턴스를 모두 정상 종료한 뒤 다시 실행. 강제 종료(kill, Windows `Stop-Process`)한 인스턴스는 행이 남으므로 30초 뒤 다시 실행 |
| `DB 스키마가 앱과 다릅니다. npm run migrate가 필요합니다` (기동 거부) | 패키지의 SQL 파일과 DB 적용 기록이 다르다 | 전체 중지 → `npm run migrate` → 기동 (중단 패치, [01_DESIGN 11.5](01_DESIGN.md#s-11-5)) |
| `스키마 확인용 락(podium:migrate)을 10초 안에 얻지 못했습니다` | migrate가 실행 중이다 | migrate 종료를 기다린 뒤 기동 |
| `DB에 더 높은 버전(x.y.z)이 적용되어 있습니다` | 낮은 버전 패키지로 migrate를 실행했다 | 올바른 버전 패키지로 실행. DB를 되돌리는 경로는 없다 |
| `이미 적용된 마이그레이션이 변경되었습니다` | 적용된 테이블 파일(`V0xx`)을 고쳤다 | 파일을 원래대로 돌리고 변경은 새 `V` 파일로 추가 |
| `SP_xxx이(가) DB에 없습니다. npm run migrate가 필요합니다` | 미적용 DB | `npm run migrate` |
| `로그 DB(...) 접속 설정이 잘못되었습니다` | `DB_LOG_*` 계정·DB 이름 오류(1044/1045/1049) | 환경 변수 확인. 네트워크 수준 실패면 경고만 남기고 기동한다 |
| `환경 변수 LOG_RETENTION_DAYS은(는) 1 이상이어야 합니다` (기동 거부) | 보관 일수를 0 이하로 넣었다 | 1 이상으로 설정. 무제한 보관 설정은 없다 |
| `환경 변수 LOG_ARCHIVE_MONTHS(N) × 28일이 LOG_RETENTION_DAYS(M)보다 짧습니다` (기동 거부) | 월 테이블 보관이 운영 보관보다 짧다 | `LOG_ARCHIVE_MONTHS`를 늘리거나 `LOG_RETENTION_DAYS`를 줄인다 |
| `환경 변수 DELIVERY_INTERVAL_MS·DELIVERY_STALL_SEC·DELIVERY_BACKLOG_MAX은(는) 1 이상이어야 합니다` (기동 거부) | 보상 전달 잡 설정을 0 이하로 넣었다 | 1 이상으로 설정. 경고를 끄는 설정은 없다 |
| `worker startup failed` | 워커가 기동 시 랭킹 정의를 읽지 못했다 | DB 연결과 `SP_LIST_RANKING_DEFINITION` 적용 여부 확인. 워커가 없으면 새 시즌 센티넬이 생기지 않아 조회가 계속 2007이다 |
| `no active api credential — all requests will be rejected` | 활성 API 키가 없다 | `node dist/apikey.js create <이름> <권한>` |
| `ER_BINLOG_CREATE_ROUTINE_NEED_SUPER` (1419, migrate가 `CREATE FUNCTION`에서 멈춤) | binlog가 켜진 MySQL에서 `log_bin_trust_function_creators = 0` | root로 `SET PERSIST log_bin_trust_function_creators = 1;` 후 다시 migrate ([D-80](02_DECISIONS.md#d-80)) |
| `ER_NO_SUCH_USER` (1449, 모든 SP 호출 실패) | SP DEFINER인 migrate 계정이 지워졌거나 호스트가 바뀌었다 | 같은 이름·호스트로 migrate 계정과 권한을 다시 만든다 ([09_OPERATIONS 2](09_OPERATIONS.md#2-패키지와-설치)) |
| `환경 변수 DB_SSL_CA이(가) 설정되지 않았습니다. 루프백이 아닌 DB 호스트(...)는 TLS CA가 필요합니다` (기동 거부, `DB_LOG_SSL_CA`도 같음) | DB가 다른 호스트인데 CA 인증서 경로가 없다 | MySQL 서버의 CA 인증서(자동 생성이면 데이터 디렉터리의 `ca.pem`)를 앱 서버에 두고 경로를 넣는다. 끄는 설정은 없다 ([D-86](02_DECISIONS.md#d-86)) |
| `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` (`Server requested authentication using caching_sha2_password, which needs the server's RSA public key`) | TLS 없이 접속했다. 서버 재기동 뒤 첫 접속처럼 전체 인증이 필요할 때 mysql2 3.27부터 공개키 조회가 막혀 있다 | 이 패키지는 항상 TLS로 접속하므로, 서버에 TLS가 꺼져 있는지(`SHOW VARIABLES LIKE 'tls_version'`가 비었는지) 확인하고 켠다 ([D-86](02_DECISIONS.md#d-86)) |
| `admin listening ... (ADMIN_ORIGINS empty: browser writes are rejected)` | 허용 Origin이 비어 있다 | 운영 화면 주소를 `ADMIN_ORIGINS`에 넣는다. curl·CLI처럼 Origin이 없는 호출은 그대로 된다 |
| upgrade `[2/5 wait stop] ... 멈추지 않았습니다` | 중지 명령 후에도 하트비트가 남았다 | 남은 인스턴스를 확인해 중지. 비정상 종료면 30초 뒤 재실행 |

## 1.2 API 응답

| result / HTTP | 의미 | 게임 서버 조치 |
|---|---|---|
| 2001 / 400 | 요청 형식 오류 (필수 필드 누락, 타입·길이 위반, 잘못된 JSON). 바디는 타입을 변환하지 않는다 — 숫자를 문자열(`"10"`)로, 배열을 값 하나로 보내도 거부된다. `message` 뒤에 어느 필드인지 붙는다 | 요청 바디·쿼리 확인 |
| 2002 / 401 | `x-api-key` 헤더가 없거나 등록되지 않은 키. 새로 발급한 키는 최대 30초 뒤부터 통과한다 | 키 확인, 발급 직후면 잠시 후 재시도 |
| 2003 / 403 | 키에 이 API의 권한이 없다 (제출은 write, 조회는 read, 보상은 reward) | 키 권한 확인, 필요하면 새 키 발급 |
| 2004 / 404 | 없는 경로 (URL·메서드 오타) | 요청 경로와 메서드 확인 |
| 1002 / 404 | 없는 시즌 (결과·보상 API) | 시즌 번호 확인 |
| 1003 / 409 | 아직 확정 전 시즌 (DELIVERING 이전) | 전달할 시즌은 `/v1/rewards/pending`으로 찾는다. 결과는 확정 뒤 조회 |
| 1101 / 404 | 없는 랭킹. 새로 등록한 랭킹은 최대 30초 뒤부터 보인다 ([D-56](02_DECISIONS.md#d-56)) | ID 확인, 등록 직후면 잠시 후 재시도 |
| 1102 / 409 | 운영 중(ACTIVE)이 아닌 랭킹 | 랭킹 상태 확인 |
| 1103 / 409 | 현재 시즌이 아니다 (시즌 경계, 잘못된 `seasonNo`) | 현재 시즌을 다시 조회. 같은 `requestId` 재시도로는 해결되지 않는다 |
| 1104 / 409 | 같은 `requestId`로 다른 내용이 이미 제출됐다 | 제출마다 새 `requestId`를 만드는지 확인 |
| 1105 / 1106 / 1107 (400) | 스코어 범위, 1회 증분(`max_delta`), 누적 상한(`score_max`) 초과 | 값 확인. SUM은 `max_delta`를 먼저 검사한다 |
| 2006 / 429 | 분당 제출 한도 초과 | 잠시 후 같은 `requestId`로 재시도 |
| 2005 / 503 | 처리 시간 초과(`API_TIMEOUT_MS`, 기본 5초). 서버에서는 반영됐을 수 있다 | 같은 `requestId`로 재시도 (반영됐으면 `replayed: true`) |
| 50001 / 500 | DB 시스템 오류 (SP 내부 오류, DB 연결 실패, DB 무응답, 풀 대기열 초과) | 같은 `requestId`로 재시도. 서버 로그의 `DB 오류 <errno> (<sqlstate>)` 또는 `DB 호출 실패 <code>`로 원인 확인. `PROTOCOL_SEQUENCE_TIMEOUT`은 호출 제한 시간 초과, `Queue limit reached`는 대기열이 찬 것이다 |
| 1301 / 404 | 지금 시각에 해당하는 시즌이 없다 (시즌 사이 공백, 종료된 랭킹) | `seasons/current`로 확인. 시즌이 생성됐는지(스케줄러) 확인 |
| 2007 / 503 | 순위표를 쓸 수 없다: 센티넬 없음(준비 전 — 워커 정지·시즌 행 지연, 재구축 중) 또는 Redis 장애 | 잠시 후 재조회. 센티넬은 시즌 시작 60초 전에 미리 생기므로 시즌 경계에서는 나지 않는다. 재구축은 100만 명 시즌 기준 BEST 약 6초, SUM 약 11초 걸린다. 그보다 오래 계속되면 Redis 연결 로그와 재구축 상태 확인 |

## 1.3 Redis

| 증상 (로그) | 원인 | 영향과 조치 |
|---|---|---|
| `redis unavailable — scores are saved to MySQL only until it recovers` | Redis 접속 불가 | 제출은 성공한다(원장 MySQL). 빈도 검사는 통과로 동작한다. 복구되면 `redis ready`가 남는다. 장애 동안의 제출은 워커 복구 잡이 순위표에 채운다(복구 후 한 주기 안) |
| `redis apply gave up ... reconciler will catch up` | 첫 시도와 재시도 2회 모두 실패 | 워커 복구 잡이 다음 주기에 맞춘다. 잦으면 Redis 지연·`REDIS_TIMEOUT_MS` 확인 |
| `redis rate limit check failed, allowing` | 빈도 검사 시간 초과 | 그 요청은 통과된다. 잦으면 Redis 지연 확인 |
| 순위표에 반영이 안 됨, 오류 로그 없음 | 시즌 센티넬(`...:ready`)이 없다 — 정산 중이거나 재구축 전 | 의도된 동작이다([01_DESIGN 5.3](01_DESIGN.md#s-5-3)). 조회는 2007을 받는다. 워커가 떠 있으면 다음 주기에 재구축되어 센티넬이 생긴다. 계속 없으면 워커 기동 여부와 `recovery cycle failed` 로그 확인 |
| `rebuilt ranking=… season=… members=N in Xms` | 센티넬이 없어 재구축함(새 시즌, Redis 유실) | 정상. 100만 명 기준 BEST 약 6초, SUM 약 11초가 기준이다. 새 시즌이 아닌데 자주 나오면 Redis 재시작·메모리 축출 확인 |
| 순위표가 비었거나 일부 멤버가 빠짐, 조회는 정상 응답(2007 아님), 오류 로그 없음 | Redis 축출 정책(`maxmemory-policy`가 `noeviction`이 아님)이 순위표 키를 지웠다. 센티넬이 남아 있어 빈 순위표를 정상으로 내보낸다 | `CONFIG GET maxmemory-policy`와 `INFO stats`의 `evicted_keys`를 확인한다. `noeviction`으로 바꾸고([01_DESIGN 1.7](01_DESIGN.md#s-1-7)) 해당 시즌 센티넬(`…:ready`)을 지우면 다음 주기에 재구축된다. 그냥 두면 1시간 1회 점검이 전체 스캔으로 채울 때까지 틀린 순위가 나간다 |
| 순위 값이 MySQL과 다름, 조회는 정상(2007 아님), 오류 로그 없음 | 시스템 밖에서 Redis 값이 바뀌었다(직접 쓰기, 코드 결함) — 자동 복구 창 밖이라 남는다([01_DESIGN 6.5](01_DESIGN.md#s-6-5)) | Redis를 직접 건드렸는지 확인한다. 해당 시즌 센티넬(`…:ready`)을 지우면 다음 주기에 재구축된다(그동안 그 시즌 조회는 2007) |
| `recovery audit mismatch … redis=A mysql=B — full reconcile` | 1시간 1회 점검에서 Redis 멤버 수가 MySQL보다 적음 | 같은 주기에 시즌 전체를 L2로 다시 훑어 채운다(조회 중단 없음). 매번 반복되면 composite 계산 실패 행(`recovery skipped member`) 확인 |
| `OOM command not allowed when used memory > 'maxmemory'` (반영 실패, `recovery cycle failed`) | Redis 메모리 한도 도달 (`noeviction`) | 원장은 안전하다. `maxmemory`를 늘리거나 끝난 시즌 키가 남았는지 확인한다. 늘리면 다음 주기에 재구축·반영이 따라잡는다 |
| `recovery cycle failed` | 복구 주기 중 DB·Redis 오류 | 다음 주기에 다시 시도한다. 연속되면 DB·Redis 연결 확인 |
| `reconcile from redis sentinel … (behind db synced_at — redis restored or failed over?)` | 센티넬 값이 DB 동기화 시각보다 이르다 — Redis가 RDB 스냅샷 복원이나 레플리카 페일오버로 과거로 돌아갔다 | 자동으로 센티넬 값부터 다시 읽어 메운다([01_DESIGN 6.2](01_DESIGN.md#s-6-2)). 조치 불필요. Redis 재시작·페일오버 원인 확인. 이전 버전이 만든 센티넬(`'1'`)이 남은 시즌은 첫 주기에 한 번 나오고 전체를 훑는다 |
| `rebuild aborted: temp keys lost members …` (`recovery cycle failed`) | 재구축 도중 Redis가 재시작·페일오버돼 임시 키 일부를 잃었다 | 교체하지 않았으므로 틀린 순위가 나가지 않는다. 다음 주기에 처음부터 다시 재구축한다. 반복되면 Redis 재시작 원인 확인 |

## 1.4 DB·잡

| 증상 | 원인 | 조치 |
|---|---|---|
| `main db unreachable — calls fail with 50001 until it recovers` (warn) | 메인 DB 연결 실패(거부·끊김·시간 초과·인증) 또는 무응답(API 호출이 `DB_QUERY_TIMEOUT_MS` 초과). 프로세스마다 상태가 바뀔 때 한 번만 남는다 | 그동안 제출·조회는 50001, 워커 잡은 `… cycle failed`로 주기마다 다시 시도한다. DB 접속을 확인한다. 다음 호출이 성공하면 `main db recovered`가 남는다(호출이 없으면 그만큼 늦게 남는다) |
| `log db unreachable — calls fail with 50001 until it recovers` (warn) | 로그 DB 연결 실패 | 제출은 계속 성공하고 이력만 빠진다(`submit log write failed`). 복구되면 `log db recovered`가 남는다 |
| `submit log write failed {제출 내용}` (warn) | 제출 이력 기록 실패 (로그 DB 연결 실패·무응답, SP 오류) | 응답과 원장에는 영향이 없고 그 제출의 이력만 빠진다. 이 줄에 같은 내용이 남는다(4.5). 연결 장애면 `log db unreachable`이 함께 남는다. 연결이 정상인데 반복되면 줄 끝의 오류 내용을 확인한다 |
| `deleted season partition left ranking=… season=… target=…` (warn) | 랭킹 수정으로 지운 시즌의 빈 파티션 삭제 실패 (MDL 대기, 스케줄러 락 60초 대기 초과면 `target=all`) | 비어 있어 서비스에는 영향이 없다. 같은 번호로 시즌을 다시 만들면 재사용된다. 남겨 두려면 그대로 두고, 지우려면 `SP_PARTITION_DROP`을 직접 호출한다 |
| 제출이 500(`DATABASE_ERROR`), 서버 로그에 `SP_SUBMIT_SCORE: DB 오류 1205` | 같은 멤버나 같은 requestId의 다른 제출이 행 락을 5초 넘게 잡았다 | 게임 서버가 같은 `requestId`로 재시도하면 처리된다(멱등). 잦으면 긴 트랜잭션이나 같은 멤버로 몰린 동시 제출을 확인한다 |
| DDL 실패 errno 1205 | 운영 테이블 MDL 대기가 2초를 넘었다 (긴 트랜잭션) | 잡이 다음 주기에 상태를 다시 보고 재시도한다(시즌 파티션 추가는 스케줄러가 매 주기 빠진 것을 채운다). 반복되면 긴 트랜잭션을 찾는다 |
| `log_ddl_audit`에 `status = 0` 행 | DDL 실행 중 세션이 끊겼다 | 대상 테이블의 실제 상태를 확인. 관리 SP는 상태를 보고 이어서 진행한다 |
| `settling stalled … transaction started before end_at is still open` (warn) | 시즌 종료 전에 시작한 트랜잭션이 settle_at 뒤 5분 넘게 열려 있다 | `INNODB_TRX`에서 오래된 트랜잭션을 찾아 원인 확인. 끝나면 정산이 저절로 시작된다 |
| `settling stalled … reconciler synced_at has not passed …` (warn) | 리컨실러 동기화 시각이 end_at + 안전마진을 넘지 못했다 | 워커 복구 잡·Redis 상태 확인(1.3). 따라잡으면 정산이 시작된다 |
| `SP_SETTLING_EXCHANGE` 1007 | settling 테이블에 다른 시즌 행이 있다 | 사람이 확인할 상황이다. 어느 시즌이 남았는지 보고 처리 |
| `SP_SETTLING_EXCHANGE` 1008 | 꺼낸 뒤 운영 파티션에 늦은 쓰기가 들어왔다 | 교환하지 않고 멈춘다. 늦은 행의 원인(시각 검사)을 확인 |
| `SP_UPDATE_SEASON_DELIVERING result 1015` (`settlement cycle failed`) | 순위 재부여가 끝나지 않았다 (재부여 도중 워커가 멈춤 등) | 다음 주기에 제재 제외부터 다시 돌아 해소된다. 반복되면 그 시즌의 `MAX(final_rank)`와 `participant_count`를 비교한다 |
| `reward tiers leave ranks a..b without reward` (warn) | 보상받는 순위 사이에 어느 구간에도 들지 않는 순위가 있다. 흔한 원인은 RANK 1~10위 + PERCENT 11%부터 | 의도한 공백이면 무시한다. 아니면 다음 시즌부터 `ranking_reward_tier`를 고친다(이미 확정에 들어간 시즌은 `tier_snapshot`에 고정됨) |
| `reward ack stalled ranking=… season=…: N pending unchanged …` (warn) | DELIVERING 시즌의 남은 전달 대상이 `DELIVERY_STALL_SEC` 동안 줄지 않았다 (게임 서버 pull 중단, ack 실패) | 게임 서버의 보상 수신·ack 로그를 확인한다. 다시 줄면 `reward ack resumed`가 남는다 |
| `DELIVERING backlog: N seasons > M` (warn) | 전달이 끝나지 않은 시즌이 임계치를 넘었다. 시즌마다 파티션이 남아 상한(8192)에 다가간다 | 게임 서버 연동 상태 확인. 포기할 시즌은 GM 강제 종료(`POST /admin/v1/rankings/{id}/seasons/{n}/force-settle`) |
| `review hold overdue ranking=… season=…: … min past review_until` (warn) | 보류한 시즌의 검수 기간이 `REVIEW_HOLD_WARN_SEC`보다 오래 지나, 그 시즌 전체의 보상이 늦어지고 있다 | 판단을 끝내고 보류를 해제한다. 해제되면 `review hold cleared`가 남는다 |
| `delivery cycle failed` | 전달 잡 DB 오류 | 다음 주기(`DELIVERY_INTERVAL_MS`, 기본 30초)에 다시 시도한다. 반복되면 DB 연결 확인 |
| `SP_PARTITION_DROP` 1006 | 비어 있지 않은 파티션 | 먼저 `SP_PARTITION_EXCHANGE`로 백업에 분리 |
| `... refresh failed N times in a row` (error) | API 키·랭킹 정의 재조회 연속 실패 | 기존 목록으로 동작 중이다. 폐기한 키와 빈도 한도 변경이 반영되지 않으므로 DB 연결을 확인 |
| `log_ranking_submit p_max had rows …` (warn) | 그날 일 파티션을 제때 만들지 못했다 (워커 정지, 로그 DB 장애) | 같은 주기에 파티션을 만들어 행을 옮겼으므로 조치는 필요 없다. 반복되면 워커와 로그 DB 연결을 확인 |
| `log cleanup cycle failed` | 로그 DB 접속 실패, 파티션 DDL 실패. 메시지에 `different definitions`(1736)이 있으면 스키마 변경 뒤 그 달 월 테이블과 구조가 다르다. `month table partition was not empty`는 월 테이블을 사람이 건드린 것이다 | 1시간 뒤 다시 시도한다. 반복되면 로그 DB 연결과 `log_ddl_audit`(로그 DB)을 확인한다. 구조 불일치면 그 월 테이블 이름을 바꾸고(`RENAME TABLE log_ranking_submit_YYYYMM TO log_ranking_submit_YYYYMM_old`, 자동 삭제 대상에서 빠짐) 다음 실행을 기다린다. 데이터는 `log_ranking_submit_xchg`에 남아 있다 |
| `log cleanup stalled: last success …` (warn) | 로그 정리 잡이 3시간 넘게 성공하지 못했다 (로그 DB 장애, 반복 실패, 정리 잡을 도는 워커 정지) | 앞의 `log cleanup cycle failed` 로그로 원인을 찾는다. 마지막 성공 후 7일 안에 풀리지 않으면 행이 `p_max`에 쌓인다. 풀리면 `log cleanup recovered`가 남는다 |
| `archive cycle failed` | 백업 분리 DDL 실패(1205 MDL 대기 등), DB 오류 | 1시간 뒤 다시 시도한다. 관리 SP는 상태를 보고 이어서 하므로 조치가 필요 없다. 반복되면 `log_ddl_audit`와 긴 트랜잭션을 확인한다 |
| `archive stalled: last success …` (warn) | 백업 분리 잡이 3시간 넘게 성공하지 못했다 | 앞의 `archive cycle failed`로 원인을 찾는다. SETTLED 시즌 파티션이 운영 테이블에 남아 상한(8192)에 다가간다. 풀리면 `archive recovered`가 남는다 |
| `season backups past history_retention: N tables …` (warn) | 시즌 종료 후 `history_retention`일이 지난 백업 테이블이 있다 | 필요하면 덤프한 뒤 `DROP TABLE`(또는 별도 스키마로 `RENAME`). 모두 정리되면 `… none left`가 남는다. 무기한 보관이면 `history_retention = 0` |

---

## 1.5 관리 API 응답

관리 API(`npm run start:admin`, [01_DESIGN 10.4](01_DESIGN.md#s-10-4))의 결과 코드다. 응답 형식은 S2S API와 같다.

| result / HTTP | 의미 | GM 조치 |
|---|---|---|
| 1401 / 401 | 아이디 또는 비밀번호가 틀림. 없는 아이디·사용중지 계정도 같다. 비밀번호 변경에서는 현재 비밀번호가 틀림 | 다시 입력. 연속 5회면 잠긴다 |
| 1402 / 423 | 연속 5회 실패로 15분 잠김. 잠긴 동안은 맞는 비밀번호도 거부(비밀번호 변경 포함) | 15분 뒤 재시도, 또는 admin이 `unlock`. 모든 admin이 잠기면 `node dist/adminctl.js reset-password --login-id <아이디>` |
| 1403 / 403 | 초기 비밀번호 상태 | `POST /admin/v1/auth/password`로 먼저 바꾼다 |
| 1404 / 404 | 없는 계정 ID | ID 확인 |
| 1405 / 403 | SP가 요청자 역할을 다시 확인해 거부 (사용중지·역할 부족) | 정상 경로에서는 2003이 먼저 난다. 이 코드가 보이면 앱의 역할 확인 누락을 조사 |
| 1406 / 400 | 자기 계정의 역할 변경·사용중지 | 다른 admin이 한다 |
| 1407 / 409 | 이미 있는 아이디 (대소문자 무시) | 다른 아이디 |
| 2002 / 401 | 세션 쿠키가 없거나, 만료(30분 유휴·12시간)·로그아웃·비밀번호 변경·사용중지로 끝남 | 다시 로그인 |
| 2003 / 403 | 역할 부족(계정·감사는 admin), 또는 허용되지 않은 `Origin` | 역할 확인. 브라우저면 `ADMIN_ORIGINS`에 화면 주소가 있는지 확인 |
| 1501 / 404 | 없는 랭킹 ID | ID 확인 |
| 1502 / 409 | 이미 있는 `ranking_code` (대소문자 구분) | 다른 코드 |
| 1503 / 409 | 지금 상태에서 바꿀 수 없음: 시즌 시작 뒤 일정 변경, ENDED 뒤 상태·일정·종료 변경, 지난 시각으로 줄이기, 끝난 랭킹 늘리기 | [01_DESIGN 2.8](01_DESIGN.md#s-2-8) 규칙 확인. 일정이나 순위 규칙을 바꿔야 하면 새 랭킹 등록 |
| 1601 / 409 | 같은 시즌·멤버에 이미 제재가 있음 | 목록(`GET /admin/v1/rankings/{id}/exclusions`)에서 확인. 사유를 바꾸려면 해제 후 다시 등록 |
| 1602 / 404 | 지정한 시즌이 없음 (아직 만들어지지 않은 미래 시즌 포함) | 시즌 번호 확인. 앞으로의 시즌까지 막으려면 전 시즌(`seasonNo` 0)으로 등록 |
| 1603 / 409 | 검수가 끝난 시즌(FINALIZING 이후)의 제재라 풀 수 없음 | 확정된 순위·보상은 바뀌지 않는다. 이미 지급된 보상은 게임 서버가 처리 ([01_DESIGN 7.8](01_DESIGN.md#s-7-8)) |
| 1604 / 404 | 해제할 제재가 없음 | 랭킹 ID·시즌 번호·멤버 ID 확인 (멤버 ID는 대소문자 구분) |
| 2009 / 400 | 비트 예산 초과 | `score_max`를 낮추거나 `time_unit`을 거칠게(MS → SEC) |
| 2010 / 400 | 일정 규칙 위반: `start_at`이 1분 이내·과거, `end_at ≤ start_at`, 잘못된 시간대, MONTHLY 시작일 29\~31일, FIXED 길이 | 값 확인 |
| 2011 / 400 | 정산 시작 지연 + 검수 기간이 시즌 길이 이상 | `settle_delay`나 `review_period`를 줄이거나 주기를 늘린다 |
| 2012 / 400 | 보상 구간 규칙 위반 (`from > to`, PERCENT 100 초과, `tier_no` 중복, 100개 초과) | 구간 확인 |
| 2013 / 503 | 시즌 스케줄러와 겹침 (3초 대기 초과, 반영 안 됨) | 잠시 후 다시 시도. 반복되면 워커 스케줄러 지연(파티션 DDL 대기)을 확인 |
| 2008 / 400 | 비밀번호 규칙 위반 (12\~128자, 아이디와 같으면 안 됨) | 규칙에 맞게 다시 입력 |

# 2. 개발 중 겪은 문제

## 2.1 SUM 첫 제출 동시 요청의 데드락

- **증상:** 같은 멤버의 SUM 첫 제출이 동시에 오면 데드락(1213).
- **원인:** `SET v = (SELECT ...)`는 SELECT가 아닌 문장의 서브쿼리라 REPEATABLE READ에서 S 락으로 읽는다. 없는 행이면 갭에 S 락이 남아 서로의 INSERT를 막았다. 또 1062로 끝난 INSERT는 상대 행에 S 락을 남겨, 이어서 FOR UPDATE로 올리면 같은 처지의 요청과 교착했다.
- **해결:** 존재 확인을 잠그지 않는 `SELECT ... INTO`로 바꾸고, 첫 INSERT가 1062면 롤백 후 처음부터 한 번 다시 한다. `TABLE_LOCK_ORDER.md`에 주의를 남겼다.

## 2.2 SUM 상한 초과가 1107이 아니라 1106으로 나옴

- **증상:** 누적 상한을 넘기려는 테스트가 1106을 받았다.
- **원인:** 테스트 기대가 틀렸다. `max_delta`는 입력만으로 판정해 트랜잭션 전에 먼저 검사하고, `score_max`는 현재 점수가 필요해 entry를 잠근 뒤 검사한다.
- **해결:** 증분을 `max_delta` 이내로 나눠 상한을 넘기는 시나리오로 고쳤다.

## 2.3 시간 단위가 SEC 이상인 랭킹의 최종 순위가 실시간 순위와 다름

- **증상:** 같은 점수, 같은 초 안의 동점자 순서가 Redis(`member_id` 순)와 정산(ms 순)에서 달랐다.
- **원인:** Redis composite는 `time_unit`으로 내림한 시간 슬롯을 쓰는데 정산 정렬은 `achieved_at`을 ms로 비교했다.
- **해결:** 정산 정렬 키를 시간 슬롯으로 바꿨다 ([D-57](02_DECISIONS.md#d-57), 구현은 가상 컬럼 [D-65](02_DECISIONS.md#d-65)).

## 2.4 composite 정밀도 손실

- **원인:** `score × 2^time_bits`가 2^53을 넘으면 double이 하위(시간) 비트를 잃어 동점 순서가 소리 없이 틀어진다. 관리 API 등록은 비트 예산을 검사한다(2009). 이 증상은 DB에 직접 넣은 정의에서만 생긴다.
- **해결:** composite 계산에서 안전 정수가 아니면 예외로 막는다. 응답은 성공으로 두고 리컨실러에 맡긴다. 리컨실러도 같은 행에서 같은 이유로 건너뛰며 `recovery skipped member` 로그를 남긴다. 근본 대책으로 등록 시 비트 예산 검사([01_DESIGN 2.7](01_DESIGN.md#s-2-7))를 넣었다([D-81](02_DECISIONS.md#d-81)).

## 2.5 RESULT 0 뒤 데이터 SELECT 실패가 성공으로 처리됨

- **원인:** SP가 `SELECT 0 AS RESULT`를 보낸 뒤 데이터 SELECT가 실패하면 핸들러의 50001이 두 번째 결과셋으로 온다. 호출부가 첫 결과셋만 보면 오류 행을 데이터로 쓴다(랭킹 정의 캐시가 비어 모든 제출이 1101).
- **해결:** `callSp`가 두 번째 결과셋의 `RESULT=50001`도 DB 오류로 던진다.

## 2.6 Windows에서 upgrade가 시작 명령 뒤 멈춤

- **원인:** 시작 명령이 띄운 백그라운드 프로세스가 출력 파이프 핸들을 물려받아, 파이프가 그 프로세스가 끝날 때까지 닫히지 않았다.
- **해결:** 명령 출력을 파이프 대신 임시 파일로 받는다 (`upgrade.ts` `runCommand`).

## 2.7 pre-commit 크리덴셜 스캔 오탐

- **증상:** 스크립트 이름 `apikey`가 크리덴셜로 탐지되어 커밋이 막혔다.
- **해결:** npm 스크립트 이름을 `credential`로 바꿨다(파일은 `src/apikey.ts` 유지). 훅을 우회(`--no-verify`)하지 않는다.

## 2.8 종료 신호가 겹치면 하트비트가 남음

- **원인:** SIGINT 뒤 SIGTERM이 오면 종료 절차가 두 번 돌고, 두 번째 `pool.end()`의 거부가 처리되지 않은 rejection으로 프로세스를 죽였다. 처리 중단 단계가 실패해도 같았다.
- **해결:** 종료 절차를 한 번만 실행하고, 처리 중단이 실패해도 하트비트 삭제·풀 종료·로그 flush는 진행한다.

## 2.9 재구축 교체 때 Redis 전체가 약 200ms 멈춤

- **증상:** 100만 명 시즌을 두 번째로 재구축할 때 Redis PING이 186~215ms 걸렸다. SLOWLOG에 교체 Lua 안의 `RENAME`이 같은 시간으로 남았다.
- **원인:** `RENAME`이 기존 라이브 키를 덮어쓰면서 100만 개 원소를 메인 스레드에서 동기로 해제했다. 그동안 다른 모든 명령(제출 반영, 조회)이 기다린다.
- **해결:** 교체 Lua가 기존 라이브 키를 `UNLINK`로 먼저 뗀 뒤 `RENAME`한다. `UNLINK`는 해제를 백그라운드 스레드로 넘기므로 lazyfree 설정과 무관하다. 수정 후에는 교체가 SLOWLOG(10ms 이상)에 나타나지 않았다. 4단계의 시즌 키 삭제도 같은 이유로 `UNLINK`를 쓴다([01_DESIGN 5.6](01_DESIGN.md#s-5-6)).

## 2.10 Redis 축출 정책이 순위표를 조용히 지움

- **증상:** 위 수정 뒤에도 SUM 재구축에서 PING이 210~240ms 나왔다. 그 시간대 SLOWLOG에는 느린 명령이 없었다.
- **원인:** LATENCY 모니터에 `eviction-del 216~255ms`가 남았다. 로컬 Redis가 `maxmemory 256MB`, `allkeys-lru`라, 재구축 중 라이브 키와 임시 키가 함께 있는 동안(약 280MB) 한도를 넘겨 키 31개를 축출했다. 축출 정책은 라이브 순위표도 지울 수 있다. 센티넬이 남아 있으면 조회가 2007이 아니라 비거나 일부만 남은 순위를 정상처럼 돌려준다.
- **해결:** Redis를 `maxmemory-policy noeviction`으로 두고 `maxmemory`를 "진행 중인 시즌 키 합 + 가장 큰 시즌 하나" 이상으로 잡는다([01_DESIGN 1.7](01_DESIGN.md#s-1-7)). 로컬은 1GB로 바꿨고, 다시 측정했을 때 축출 0개, 최대 PING 11~22ms였다.
- **이후:** 100만 명 측정을 마친 뒤 로컬은 512MB로 되돌렸다. 평소 테스트(수만 명 규모)는 2026-10-09 2,000건/초 측정에서도 최대 378MB였다. 100만 명 규모를 다시 잴 때만 1GB 이상으로 올린다.

## 2.11 부하 테스트 처리량이 기존 측정보다 15~20% 낮음

- **증상:** 같은 PC·같은 조건에서 2,000건/초를 걸었는데 처리량이 1,600~1,690건/초에서 멈췄다(기존 측정 1,997건/초). 1,000건/초는 정상이었다.
- **원인:** 코드가 아니라 PC 상태였다. 6.5일 켜 둔 PC에서 API(Node 1스레드) 1코어 상한이 내려가 있었다. 기존 측정 커밋(82dfe5f)의 API, 워커 끔, k6·load.mjs 모두 같은 값이었고, 재부팅 후에는 1,980건/초로 돌아왔다. Redis(512MB, 최대 378MB, 축출 0)는 원인이 아니었다. 상세: [07_K6_LOAD_TEST 5.3](07_K6_LOAD_TEST.md#53-2000건초-처리량-저하-진단-2026-10-09)
- **해결:** 상한 근처(1,500건/초 이상)를 재기 전에는 PC를 재부팅한다. 결과가 기존 측정과 다르면 먼저 기존 커밋으로 같은 조건을 재서 코드 문제인지 환경 문제인지 가른다.

## 2.12 정산 정렬 인덱스를 정적 SP가 타지 못함

- **증상:** 가순위 UPDATE가 함수 키 정렬 인덱스 대신 PRIMARY + filesort를 탔다(EXPLAIN).
- **원인:** 함수 키 인덱스는 식이 상수까지 같아야 쓰인다. 정적 SP는 시즌 시작 시각을 변수로밖에 쓸 수 없다.
- **해결:** 같은 식의 가상 컬럼 `settle_slot`에 인덱스를 걸고 이름으로 정렬한다 ([D-65](02_DECISIONS.md#d-65)).

## 2.13 미종료 트랜잭션 검사가 열린 트랜잭션을 못 잡음

- **증상:** 마감 전에 연 트랜잭션이 있어도 `SP_START_SETTLING`이 1010을 돌려주지 않았다(회귀 테스트 [정산 T1](08_TEST_CASES.md#정산)).
- **원인:** `INNODB_TRX.trx_started`는 세션 `time_zone`이 아니라 서버 시스템 시간대(KST)로 나온다.
- **해결:** `CONVERT_TZ(trx_started, 'SYSTEM', '+00:00')`로 바꿔 비교한다 ([D-66](02_DECISIONS.md#d-66)). 커밋 직후 0.1초 안에는 끝난 트랜잭션이 아직 보인다(InnoDB 캐시). 정산 잡은 다음 주기에 다시 보면 된다.

## 2.14 풀을 거치지 않은 세션에서 SP 시각이 KST로 기록될 수 있음

- **원인:** `NOW(3)`은 호출 세션의 time_zone을 따른다. 앱 풀만 +00:00으로 고정돼 있었다.
- **해결:** SP와 직접 쿼리를 `UTC_TIMESTAMP(3)`으로 바꿨다 ([D-66](02_DECISIONS.md#d-66), 회귀 테스트 [시즌 스케줄러 G9](08_TEST_CASES.md#시즌-스케줄러)).

## 2.15 바디의 숫자 문자열·숫자 memberId가 통과함

- **증상:** `value: "10"`, `memberId: 123`이 2001 없이 처리됐다(회귀 테스트 [장애 주입 X1](08_TEST_CASES.md#장애-주입-api)).
- **원인:** Fastify 기본 검증기(Ajv)가 `coerceTypes: 'array'`라 바디 타입도 바꿔 받는다.
- **해결:** 바디만 타입 변환을 끈 검증기를 따로 둔다. 쿼리·경로는 그대로 변환한다 ([D-71](02_DECISIONS.md#d-71)).

## 2.16 DB 연결이 끊기면 제출이 5000으로 나감

- **증상:** 메인 DB가 끊긴 동안 제출이 50001이 아니라 5000(미분류)으로 응답됐고, 끊김·회복 로그가 없었다(회귀 테스트 [장애 주입 X17](08_TEST_CASES.md#장애-주입-api)).
- **원인:** `callSp`가 SP 결과의 50001만 변환하고, 연결 오류는 그대로 다시 던졌다.
- **해결:** 호출 자체의 실패도 `DATABASE_ERROR`(50001)로 던지고, 연결 상태는 바뀔 때만 `… db unreachable`/`recovered`를 남긴다 ([D-71](02_DECISIONS.md#d-71)).

## 2.17 DB가 응답하지 않으면 풀 대기열이 끝없이 쌓임

- **증상:** 무응답 동안 요청이 대기열에 계속 쌓이고, 2005 응답 뒤에도 지워지지 않았다. 회복 뒤에는 이미 포기한 요청부터 처리하느라 새 요청까지 2005를 받는다.
- **원인:** 풀에 대기열 상한이 없었고(mysql2 기본 무제한), 쿼리 제한 시간도 없어 응답 없는 커넥션이 묶인 채 남았다.
- **해결:** 대기열을 커넥션 수 × 20으로 제한하고, API의 DB 호출에 `DB_QUERY_TIMEOUT_MS`(20초)를 둬 넘으면 커넥션을 버린다. 처리 제한 기본값은 5초로 줄였다 ([D-71](02_DECISIONS.md#d-71), 회귀 테스트 [장애 주입 X22](08_TEST_CASES.md#장애-주입-api)).

## 2.18 월 테이블 목록 조회가 1411로 실패함

- **증상:** `SP_LOG_ARCHIVE_DROP`이 `Incorrect datetime value: '_audit01' for function str_to_date`(1411)로 실패했다(회귀 로그 정리 구간).
- **원인:** `information_schema.TABLES`를 이름 REGEXP로 거르고 `STR_TO_DATE`로 날짜를 만들었는데, 옵티마이저가 변환식을 거르기보다 먼저 다른 테이블 이름(`log_ddl_audit`)에 적용했다. SP 안의 대입문이라 strict 모드에서 경고가 아니라 오류가 됐다.
- **해결:** 목록 조회 안에서는 `YYYYMM` 문자열로 비교하고, 고른 값 하나만 따로 날짜로 바꾼다. 시즌 백업 쪽 SP는 이름을 읽지 않고 시즌 행에서 이름을 만들어 맞춘다.

## 2.19 오프라인 패키지 압축 중 Windows tar가 충돌함

- **증상:** `npm run package:offline`이 tar 단계에서 상태 코드 3221225477(`0xC0000005`, 접근 위반)로 실패했다. 출력은 없었다.
- **원인:** Windows 기본 tar(bsdtar 3.8.9)가 시스템 코드 페이지(CP949)로 표현 못 하는 파일 이름에서 충돌한다. `@fastify/send`의 테스트 폴더 `snow ☃`가 그렇다. `--options hdrcharset=UTF-8`을 줘도 같았다.
- **해결:** 실행에 쓰지 않는 `node_modules/@fastify/send/test`를 압축에서 뺀다(`scripts/package.mjs`). 의존성을 더한 뒤 같은 충돌이 나면, 패키지 폴더별로 나눠 압축해 원인 경로를 찾고 제외 목록에 더한다 ([D-84](02_DECISIONS.md#d-84)).

## 2.20 mysql2 3.27로 올리자 빈 MySQL에서 migrate가 접속하지 못함

- **증상:** Dependabot 묶음 PR의 CI에서 `npm run migrate`가 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`로 실패했다. 로컬은 그대로 됐다.
- **원인:** `caching_sha2_password` 계정은 서버에 비밀번호 캐시가 없을 때(새 서버, 재기동 직후) 전체 인증을 한다. TLS가 없으면 서버 RSA 공개키를 받아야 하는데, mysql2 3.27부터 기본으로 막혔다. CI는 매번 새 MySQL이라 바로 드러났고, 로컬은 캐시가 있어 지나갔다. 로컬도 MySQL을 재기동하면 같은 실패가 난다.
- **해결:** 모든 풀을 항상 TLS로 접속한다. 루프백이 아닌 호스트는 CA 경로를 필수로 둔다. 공개키 조회 허용(`allowPublicKeyRetrieval`)은 중간자 위험이 있어 쓰지 않았다 ([D-86](02_DECISIONS.md#d-86)).
