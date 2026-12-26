# Podium DE — 스키마

`podium_de`(메인)와 `podium_de_log`(로그 DB) 스키마의 테이블 색인과 ERD다. 컬럼 정의는 `database/tables/`, `database_log/tables/`와 [01_DESIGN](01_DESIGN.md)의 DDL이 기준이며, 이 문서는 컬럼을 반복하지 않는다. 테이블을 추가하거나 관계가 바뀌면 이 문서도 함께 고친다.
본문과 다이어그램 괄호 안의 절 번호(예: `(4.3)`)는 [01_DESIGN](01_DESIGN.md)의 절이다. 용어는 [00_GLOSSARY](00_GLOSSARY.md).

## 1. 테이블 목록

행을 만드는 주체로 나눈다. 시스템 관리 테이블 중 일부는 관리자가 특정 컬럼만 바꿀 수 있으며, "관리자 조작" 열에 적는다.

### 1.1 관리자 등록

GM 도구(관리 API)로 행을 만든다. `api_credential`은 CLI로 만든다. 첫 `admin_account`도 관리 CLI(`npm run admin`)로 만든다.

| 테이블 | 용도 | 파티션 | 생명주기 | 상세 |
| --- | --- | --- | --- | --- |
| `ranking_definition` | 랭킹 정의 (갱신 규칙, 정렬, 일정, 보관, 검증 설정). 순위 규칙은 등록 후 불변 | — | 영구 | [2.1](01_DESIGN.md#s-2-1), [2.7](01_DESIGN.md#s-2-7), [2.8](01_DESIGN.md#s-2-8) |
| `ranking_reward_tier` | 랭킹별 보상 구간 (순위·백분율 → `reward_code`) | — | 영구. 정산 시 `tier_snapshot`에 고정 | [2.6](01_DESIGN.md#s-2-6) |
| `ranking_exclusion` | 제재로 순위에서 제외할 멤버 (`season_no = 0`은 전 시즌) | — | 영구 | [7.8](01_DESIGN.md#s-7-8) |
| `api_credential` | 서버 간 호출 API 키 (해시와 권한) | — | 폐기 후에도 보관 | [10.1](01_DESIGN.md#s-10-1) |
| `admin_account` | GM 계정 (역할, scrypt 해시, 실패 횟수·잠금) | — | 지우지 않음(사용중지) | [10.4](01_DESIGN.md#s-10-4) |

### 1.2 시스템 관리

서버(제출 API, 워커 잡, 러너)가 행을 만들고 바꾼다.

| 테이블 | 용도 | 쓰는 주체 | 관리자 조작 | 파티션 | 생명주기 | 상세 |
| --- | --- | --- | --- | --- | --- | --- |
| `ranking_season` | 랭킹별 시즌 일정과 상태 | 시즌 스케줄러 (자동 생성, OPEN·CLOSED), 정산 잡 (SETTLING~DELIVERING), 전달 잡 (SETTLED) | 검수 보류·조기 확정, DELIVERING 강제 종료 (일정은 랭킹 정의로 계산, [D-79](02_DECISIONS.md#d-79)) | — | 영구 | [3.1](01_DESIGN.md#s-3-1), [3.4](01_DESIGN.md#s-3-4), [7.5](01_DESIGN.md#s-7-5), [7.7](01_DESIGN.md#s-7-7) |
| `ranking_entry` | 시즌별 멤버 스코어와 정산 결과(순위, 보상 상태) (운영 테이블, 랭킹 간 공유) | 제출 API, 정산 잡, 보상 ack API | — | 시즌 | 자기 시즌과 다음 시즌 모두 SETTLED(마지막 시즌은 자기 시즌)에 분리 | [4.2](01_DESIGN.md#s-4-2), [7.4](01_DESIGN.md#s-7-4), [7.7](01_DESIGN.md#s-7-7), [8.2](01_DESIGN.md#s-8-2) |
| `ranking_submit_key` | 제출 멱등 키 (재전송 판별, 하드 검증 거부 사유) | 제출 API | — | 시즌 | 자기 시즌 SETTLED에 분리 | [4.4](01_DESIGN.md#s-4-4), [8.2](01_DESIGN.md#s-8-2) |
| `ranking_entry_settling` | 정산 작업 테이블 (entry 시즌 파티션을 꺼내 가순위를 매긴 뒤 되돌림) | 정산 잡 | — | — | 평소 비어 있음 | [7.3](01_DESIGN.md#s-7-3) |
| `ranking_season_top` | 시즌별 상위 `top_size` | 정산 잡 (FINALIZING) | — (검수 후 제재 시 `sanctioned`는 제재 처리가 갱신, [D-78](02_DECISIONS.md#d-78)) | — | 영구 | [8.4](01_DESIGN.md#s-8-4) |
| `ranking_suspicion` | 어뷰징 포인트 근거 (규칙별 가중치) | 리컨실러 (소프트 탐지), 제출 SP (하드 검증 거부) | — | — | 영구 | [9.2](01_DESIGN.md#s-9-2), [9.3](01_DESIGN.md#s-9-3) |
| `log_ddl_audit` | `SP_EXEC_DDL` 실행 감사 로그 | 관리 SP | — | — | 영구 | [11.4](01_DESIGN.md#s-11-4) |
| `job_state` | 워커 잡별 동기화 시각 (리컨실러 등) | 워커 잡 | — | — | 영구 | [11.4](01_DESIGN.md#s-11-4) |
| `instance_heartbeat` | 실행 중인 API·워커·관리 API 인스턴스 | API·워커·관리 API 하트비트 | — | — | 정상 종료 시 삭제, 1시간 경과 행 정리 | [11.4](01_DESIGN.md#s-11-4) |
| `admin_session` | GM 로그인 세션 (토큰 해시, 유휴·최대 만료) | 관리 API (로그인, 요청마다 확인) | — | — | 로그아웃·만료·비밀번호 변경·사용중지 때 삭제 | [10.4](01_DESIGN.md#s-10-4) |
| `schema_migration` | 마이그레이션 적용 이력 | 러너 (테이블도 러너가 직접 생성) | — | — | 영구 | [11.5](01_DESIGN.md#s-11-5) |

### 1.3 로그 DB (`podium_de_log`)

물리적으로 분리된 DB다. 장애가 서비스로 번지지 않게 메인과 떼어 둔다 ([D-48](02_DECISIONS.md#d-48)). 메인 DB와 FK로 묶지 않는다.

| 테이블 | 용도 | 쓰는 주체 | 파티션 | 생명주기 | 상세 |
| --- | --- | --- | --- | --- | --- |
| `log_ranking_submit` | 인증·형식 검사를 통과한 모든 제출의 처리 결과 이력 (감사, 어뷰징·장애 조사) | 제출 API (응답 후, 별도 풀) | 일 단위 | `LOG_RETENTION_DAYS` 후 월 테이블 `log_ranking_submit_YYYYMM`으로 이동, `LOG_ARCHIVE_MONTHS` 후 월 테이블 DROP | [4.5](01_DESIGN.md#s-4-5) |
| `log_admin_audit` | GM 조작 감사 로그 (변경 전·후, 비밀 필드 가림) | 관리 API·관리 CLI (조작 후, 별도 풀) | — | 영구, 추가 전용 | [10.4](01_DESIGN.md#s-10-4) |
| `log_ddl_audit` | 로그 DB `SP_EXEC_DDL` 실행 감사 로그 (메인과 같은 구조) | 로그 DB 관리 SP | — | 영구 | [4.5](01_DESIGN.md#s-4-5), [11.4](01_DESIGN.md#s-11-4) |
| `schema_migration` | 로그 DB 마이그레이션 적용 이력 | 러너 | — | 영구 | [11.5](01_DESIGN.md#s-11-5) |

**메인 DB 백업 테이블**: `{원본}_r{rankingId}_s{seasonNo}` 이름의 일반 테이블이다(`ranking_entry`, `ranking_submit_key`). 시즌마다 생기며 `history_retention`이 지나면 경고하고, 삭제는 운영자가 한다 ([8.3](01_DESIGN.md#s-8-3), [11.4](01_DESIGN.md#s-11-4)).

**로그 DB 월 테이블**: `log_ranking_submit_YYYYMM` 이름의 일 파티션 테이블이다(운영 테이블과 구조·일 경계가 같다). 그 달의 일 파티션을 처음 옮길 때 생기고 `LOG_ARCHIVE_MONTHS`가 지나면 로그 정리 잡이 DROP한다. `log_ranking_submit_xchg`는 옮기는 동안만 있는 교환 테이블이다 ([4.5](01_DESIGN.md#s-4-5)).

**코드 컬럼**: 상태·구분값은 `TINYINT UNSIGNED`이고 값의 의미는 `src/core/codes.ts`에 있다 ([D-46](02_DECISIONS.md#d-46)).

## 2. ERD

관계는 논리 관계다. FK 제약은 걸지 않는다. 파티션 테이블은 FK를 쓸 수 없고, 나머지는 키 구조를 설계에 맞췄다 ([D-35](02_DECISIONS.md#d-35)). 아래는 키와 주요 컬럼만 보인다.

```mermaid
erDiagram
    ranking_definition ||--o{ ranking_reward_tier : "보상 구간"
    ranking_definition ||--o{ ranking_season : "시즌"
    ranking_definition ||--o{ ranking_exclusion : "제재 (season_no 0 = 전 시즌)"
    ranking_season ||--o{ ranking_entry : "스코어와 결과"
    ranking_season ||--o{ ranking_submit_key : "멱등 키"
    ranking_season ||--o{ ranking_season_top : "상위 N 영구"
    ranking_season ||--o{ ranking_suspicion : "어뷰징 근거"

    ranking_definition {
        int ranking_id PK
        varchar ranking_code UK
        tinyint status "RankingStatus"
        tinyint update_rule "UpdateRule"
        tinyint sort_order "SortOrder"
        tinyint cycle_type "CycleType"
        int cycle_value "FIXED 주기 (초)"
    }
    ranking_reward_tier {
        int ranking_id PK
        smallint tier_no PK
        tinyint range_type "RangeType"
        varchar reward_code
    }
    ranking_season {
        int ranking_id PK
        int season_no PK
        datetime start_at
        datetime end_at
        tinyint status "SeasonStatus"
        int forced_by "GM 강제 종료 (계정 ID)"
    }
    ranking_entry {
        int ranking_id PK
        int season_no PK
        varchar member_id PK
        bigint score
        datetime achieved_at
        int version
        int final_rank "SETTLING 이후"
        tinyint reward_status "RewardStatus"
    }
    ranking_submit_key {
        int ranking_id PK
        int season_no PK
        varchar request_id PK "멱등 키"
        varchar member_id
        bigint input_value
        varchar rejected
    }
    ranking_season_top {
        int ranking_id PK
        int season_no PK
        int final_rank PK
        varchar member_id
    }
    ranking_exclusion {
        int ranking_id PK
        int season_no PK "0 = 전 시즌"
        varchar member_id PK
    }
    ranking_suspicion {
        bigint suspicion_id PK
        int ranking_id
        int season_no
        varchar member_id
        varchar rule_code
    }
```

운영 테이블은 랭킹 데이터와 관계가 없다.

```mermaid
erDiagram
    admin_account ||--o{ admin_session : "세션"

    log_ddl_audit {
        bigint log_ddl_audit_id PK
        tinyint status "DdlAuditStatus"
    }
    job_state {
        varchar job_name PK
        int ranking_id PK "0 = 랭킹 무관"
        int season_no PK "0 = 시즌 무관"
        datetime synced_at
    }
    instance_heartbeat {
        char instance_id PK "UUID"
        tinyint process_type "ProcessType"
        datetime last_seen_at
    }
    schema_migration {
        varchar script_name PK
        char checksum
    }
    api_credential {
        int api_credential_id PK
        binary key_hash UK
        tinyint scopes "ApiScope"
    }
    admin_account {
        int admin_account_id PK
        varchar login_id UK
        tinyint role "AdminRole"
        tinyint status "AdminStatus"
    }
    admin_session {
        bigint admin_session_id PK
        binary token_hash UK
        int admin_account_id
        datetime expires_at
    }
```

로그 DB(`podium_de_log`)는 메인 DB와 관계를 맺지 않는다. `ranking_id`, `request_id`, `member_id`는 조사용 값으로만 담는다.

```mermaid
erDiagram
    log_ranking_submit {
        bigint log_ranking_submit_id PK
        datetime created_at PK "일 파티션 키"
        int ranking_id
        varchar request_id
        varchar member_id
        int result_code
        json meta
    }
    log_admin_audit {
        bigint log_admin_audit_id PK
        int admin_account_id
        varchar action
        int result_code
    }
    log_ddl_audit {
        bigint log_ddl_audit_id PK
        tinyint status "DdlAuditStatus"
    }
```

## 3. 등록부터 시즌 종료까지

관리자가 랭킹을 등록한 뒤 시즌 하나가 시작되고 보상 전달까지 끝나는 순서다. 화살표 옆 괄호는 그 단계에서 쓰는 테이블이다. 상태 이름은 `SeasonStatus`, 상세는 01_DESIGN 3\~7장.

시즌 상태 전이의 archify 다이어그램(workflow 형식): [diagrams/season-status.html](https://trisakion0500.github.io/podium-de/diagrams/season-status.html) (브라우저에서 열기, 원본 `diagrams/season-status.json`). 상태 정의는 [01_DESIGN 3.5](01_DESIGN.md#s-3-5)에 있으며, 바꾸면 이 그림도 고친다.

```mermaid
sequenceDiagram
    autonumber
    actor GM as 관리자 (GM 도구)
    participant GS as 게임 서버
    participant API as API
    participant W as 워커 (스케줄러·정산·전달·리컨실러)
    participant R as Redis
    participant L as 로그 DB

    Note over GM,L: 등록 (2.1, 2.6, 3.3)
    GM->>API: 랭킹 등록 + 보상 구간 (관리 API)
    API->>API: 등록 검증 (2.7)
    Note right of API: ranking_definition, ranking_reward_tier INSERT
    W->>W: 다음 주기에 시즌 행 (SCHEDULED)·시즌 파티션 생성 (3.3)

    Note over GM,L: 시즌 진행 (3.5, 4장)
    W->>R: start_at 60초 전, 복구 잡이 센티넬 없음 감지 → 빈 재구축 → 센티넬(:ready) 설정 (D-60)
    W->>W: start_at 도달 → OPEN
    W->>W: 다음 시즌 행·파티션을 미리 생성 (ranking_season)
    GS->>API: 스코어 제출 (seasonNo, requestId)
    Note right of API: ranking_entry, ranking_submit_key<br/>[start_at, end_at) 시각 검사
    API->>R: composite 반영
    API-)L: 제출 이력 (모든 결과, 응답 후)
    W->>R: 리컨실러 차분 반영 (ranking_entry → Redis)
    Note right of W: job_state 동기화 시각<br/>ranking_suspicion 소프트 탐지
    GM->>API: 제재 등록 (언제든)
    Note right of API: ranking_exclusion, 실시간 순위에서 ZREM

    Note over GM,L: 마감과 정산 (7.1~7.3)
    W->>W: end_at 도달 → CLOSED (제출은 시각 검사로 이미 거부)
    W->>W: settle_at + 미종료 트랜잭션 없음 + 동기화 시각 통과 → SETTLING
    Note right of W: ranking_entry 파티션 → ranking_entry_settling (꺼내기)<br/>→ final_rank 가순위 UPDATE<br/>→ ranking_entry 파티션으로 되돌리기
    W->>R: 시즌 키 삭제 (센티넬 먼저)
    W->>W: REVIEW, review_until 기록

    Note over GM,L: 검수와 확정 (7.5, 7.6)
    GM->>API: 검수 보류 / 조기 확정 / 제재 추가 (선택)
    Note right of API: ranking_season.review_hold, ranking_exclusion
    W->>W: review_until 경과 (검수 보류 없음) → FINALIZING
    Note right of W: 제재 제외·순위 재부여 (ranking_entry)<br/>participant_count, tier_snapshot (ranking_season)<br/>reward_code·reward_status 판정<br/>상위 top_size → ranking_season_top
    W->>W: DELIVERING
    W-->>GS: 보상 준비 완료 웹훅 (신호만, 2차 이후 범위)

    Note over GM,L: 보상 전달 (7.7)
    GS->>API: 전달 대기 시즌 조회 (/v1/rewards/pending, 주기 확인)
    Note right of API: DELIVERING 시즌과 남은 건수, 오래된 시즌부터
    loop PENDING이 남아 있는 동안
        GS->>API: 보상 목록 조회 (member_id 커서, 최대 1,000건)
        GS->>GS: 우편 발송 (멱등 키 ranking_id, season_no, member_id)
        GS->>API: ack (발송 성공 건만, 최대 1,000건)
        Note right of API: ranking_entry PENDING → DELIVERED (조건부, 멱등)<br/>반영 안 된 member_id는 notApplied
    end
    W->>W: 전달 잡: 남은 대상(PENDING) 0 → SETTLED (D-70)
    Note right of W: ranking_submit_key 파티션 → 백업<br/>이전 시즌 ranking_entry 파티션 → 백업 (8.2)
    GS->>API: 지난 시즌 결과·내 결과 (DELIVERING 이후, 백업 분리 전까지) / 시즌 Top N (영구)
```

- 시즌 랭킹은 "시즌 진행"부터 "보상 전달"까지가 시즌마다 반복된다. 정산은 다음 시즌과 병렬로 진행된다 (3.2).
- 영구 랭킹(`cycle_type = NONE`, `end_at` 없음)은 정산·보상·아카이브가 없다 (2.5).
- 전달이 끝나지 않으면 시즌은 DELIVERING에 남는다. 포기는 GM 강제 종료로만 한다 (7.7).
- 결과·보상 API는 DELIVERING 전 시즌을 1003으로 거부한다. 확정 중의 순위·보상 상태는 아직 바뀌는 값이다.

## 4. 데이터 흐름

3절의 단계를 기준으로 데이터가 어느 테이블에서 어디로 가는지 그린다. 화살표의 번호는 아래 표의 단계다. 굵은 화살표(`==>`)는 파티션 EXCHANGE로, 행 복사 없이 데이터 파일이 통째로 옮겨진다 (8.1).

같은 흐름의 archify 다이어그램(dataflow 형식): [diagrams/season-data.html](https://trisakion0500.github.io/podium-de/diagrams/season-data.html) (브라우저에서 열기, 원본 `diagrams/season-data.json`). 아래 Mermaid와 내용이 같으며, 흐름을 바꾸면 둘 다 고친다.

```mermaid
flowchart LR
    GM([관리자])
    GS([게임 서버])

    subgraph ADMIN[관리자 등록]
        DEF[ranking_definition]
        TIER[ranking_reward_tier]
        EXC[ranking_exclusion]
    end

    subgraph LIVE[운영 테이블]
        SEA[ranking_season]
        KEY[("ranking_submit_key<br/>시즌 파티션")]
        ENT[("ranking_entry<br/>시즌 파티션<br/>스코어 + 결과")]
        SUS[ranking_suspicion]
    end

    RD[("Redis<br/>시즌 ZSET")]
    SLOG[("로그 DB<br/>log_ranking_submit<br/>일 파티션")]

    subgraph RESULT[정산]
        STL[ranking_entry_settling]
        HALL[ranking_season_top]
    end

    subgraph BACKUP[백업 테이블 — history_retention 후 경고, 운영자 삭제]
        EB[ranking_entry_r_s]
        KB[ranking_submit_key_r_s]
    end

    GM -- "① 등록" --> DEF & TIER
    DEF -- "① 시즌 생성" --> SEA
    GS -- "② 제출" --> KEY & ENT
    GS -. "② 제출 이력 (모든 결과)" .-> SLOG
    SLOG -. "LOG_RETENTION_DAYS 후 월 테이블로 이동, LOG_ARCHIVE_MONTHS 후 DROP" .-> SLOG
    ENT -- "② 즉시 반영 · 리컨실러" --> RD
    ENT -- "② 소프트 탐지" --> SUS
    GM -- "② 제재 (언제든)" --> EXC
    EXC -. "② 실시간 순위에서 제외" .-> RD
    ENT == "③ EXCHANGE 꺼내기" ==> STL
    STL == "③ 가순위 후 EXCHANGE 되돌리기" ==> ENT
    TIER -- "④ tier_snapshot 고정" --> SEA
    EXC -- "④ 제외 · 순위 재부여" --> ENT
    SEA -- "④ 보상 구간 판정" --> ENT
    SUS -- "④ 검수 목록 정렬 (포인트)" --> GM
    ENT -- "④ 상위 top_size" --> HALL
    ENT -- "⑤ PENDING 목록" --> GS
    GS -- "⑤ ack → DELIVERED" --> ENT
    ENT -- "⑤ 결과 조회" --> GS
    HALL -- "Top N 조회 (영구)" --> GS
    KEY == "⑥ 자기 시즌 SETTLED" ==> KB
    ENT == "⑥ 자기 · 다음 시즌 SETTLED (마지막 시즌은 자기)" ==> EB
```

| 단계 | 3절 구간 | 데이터 이동 |
| --- | --- | --- |
| ① | 등록 | 관리자 입력(관리 API) → `ranking_definition`, `ranking_reward_tier`. 워커 스케줄러가 정의로부터 `ranking_season` 행과 시즌 파티션 생성 |
| ② | 시즌 진행 | 제출 → `ranking_entry`, `ranking_submit_key` → Redis. 인증·형식 검사를 통과한 제출의 결과는 모두 로그 DB `log_ranking_submit`에 따로 남는다. 리컨실러가 `ranking_entry` 변경분을 Redis에 다시 맞추고 `ranking_suspicion`에 소프트 탐지 근거를 쌓는다. 하드 검증 거부 근거는 제출 SP가 쌓는다. 제재(`ranking_exclusion`) 대상은 Redis에서 빠진다 |
| ③ | 마감과 정산 | `ranking_entry` 파티션을 `ranking_entry_settling`으로 꺼내(EXCHANGE) `final_rank` 가순위를 매기고 같은 파티션으로 되돌린다(EXCHANGE). 행 복사 없음. Redis 시즌 키 삭제 |
| ④ | 검수와 확정 | `ranking_exclusion`으로 제외·재순위, `ranking_reward_tier` → `ranking_season.tier_snapshot` → `ranking_entry.reward_code`, 어뷰징 포인트순 검수 목록, 상위 N → `ranking_season_top` |
| ⑤ | 보상 전달 | `ranking_entry` PENDING → 게임 서버 → ack로 DELIVERED. 남은 대상이 0이면 워커 전달 잡이 SETTLED로 넘긴다 ([D-70](02_DECISIONS.md#d-70)). 결과는 `ranking_entry`, Top N은 `ranking_season_top`에서 조회한다 |
| ⑥ | SETTLED 이후 | `ranking_submit_key`(자기 시즌 SETTLED), `ranking_entry`(자기·다음 시즌 SETTLED, 마지막 시즌은 자기 시즌) 파티션 → 백업 테이블(EXCHANGE). 백업은 `history_retention` 후 경고(삭제는 운영자) |

- Redis는 `ranking_entry`의 투영이다. 언제든 MySQL로 재구축할 수 있으므로 흐름의 끝점이 아니다 (1.5, 6.3).
- 로그 DB는 서비스 경로가 아니라서 시즌과 무관하게 날짜로 정리하며, 데이터가 찬 일 파티션을 DROP한다 (4.5).
- 운영 테이블(`ranking_entry`, `ranking_submit_key`)에서 데이터가 빠질 때는 항상 EXCHANGE를 쓴다. 데이터가 찬 파티션을 직접 DROP하지 않는다 (8.1).

## 5. 스코어 적용

4절 ②의 "제출" 한 건이 처리되는 순서다. 점선 상자 안이 `SP_SUBMIT_SCORE`이고, 상세는 [01_DESIGN 2.3](01_DESIGN.md#s-2-3), [4.1](01_DESIGN.md#s-4-1)\~[4.5](01_DESIGN.md#s-4-5), [5.3](01_DESIGN.md#s-5-3).

같은 흐름의 archify 다이어그램(workflow 형식, 레인별): [diagrams/score-submit.html](https://trisakion0500.github.io/podium-de/diagrams/score-submit.html) (브라우저에서 열기, 원본 `diagrams/score-submit.json`). 아래 Mermaid와 내용이 같으며, 흐름을 바꾸면 둘 다 고친다.

```mermaid
flowchart TD
    IN["게임 서버 제출 (인증·형식 검사 통과)<br/>memberId, value, seasonNo, requestId, meta"] --> DEF{"랭킹 정의 캐시에 있음?<br/>(30초 재조회, D-56)"}
    DEF -- "없음" --> XN["RANKING_NOT_FOUND 1101"]
    DEF -- "있음" --> RATE{"제출 빈도<br/>max_submit_per_min<br/>(Redis 카운터, 장애 시 통과)"}
    RATE -- "초과" --> X0["2006 거부<br/>(멱등 키 없음)"]
    RATE -- "통과" --> ACT

    subgraph SP["SP_SUBMIT_SCORE (MySQL, 한 트랜잭션)"]
        ACT{"ranking_definition.status<br/>= ACTIVE?"}
        ACT -- "아니오" --> X1["RANKING_INACTIVE<br/>(멱등 키 없음)"]
        ACT -- "예" --> SEA{"seasonNo가 현재 시즌?<br/>UTC_TIMESTAMP(3) ∈ [start_at, end_at)"}
        SEA -- "아니오" --> X2["SEASON_MISMATCH / 시즌 밖<br/>(멱등 키 없음)"]
        SEA -- "예" --> IDEM{"ranking_submit_key에<br/>같은 requestId?"}
        IDEM -- "있음, 같은 내용" --> RP["재전송: 반영 안 함<br/>현재 entry 상태 반환, replayed = 1<br/>(이전에 거부였으면 같은 거부)"]
        IDEM -- "있음, 다른 내용" --> X3["IDEMPOTENCY_CONFLICT"]
        IDEM -- "없음" --> HARD{"하드 검증<br/>범위, max_delta, SUM 결과 ≤ score_max"}
        HARD -- "위반" --> REJ["ranking_submit_key INSERT<br/>rejected = 사유<br/>(REJECTED 규칙이 켜져 있으면 트랜잭션 밖에서<br/>ranking_suspicion에 근거 적재, D-83)"]
        REJ --> X4["거부 반환"]
        HARD -- "통과" --> RULE{"update_rule"}
        RULE -- "BEST" --> BEST["ranking_entry ODKU<br/>새 기록이 더 좋을 때만<br/>achieved_at, version, updated_at 갱신<br/>score는 마지막에 (4.3)"]
        RULE -- "SUM" --> SUMQ{"entry 행 있음?"}
        SUMQ -- "없음, 증분 ≤ 0" --> NOROW["entry 행 만들지 않음 (D-32)<br/>score = 0, version = 0 반환"]
        SUMQ -- "없음, 증분 > 0" --> SUMI["ranking_entry INSERT<br/>score = 증분, version = 1"]
        SUMQ -- "있음" --> SUMU["score = GREATEST(score + 증분, 0)<br/>실제로 바뀔 때만<br/>achieved_at, version, updated_at 갱신"]
        BEST --> KEYW
        NOROW --> KEYW
        SUMI --> KEYW
        SUMU --> KEYW
        KEYW["ranking_submit_key INSERT<br/>member_id, input_value"] --> RET["COMMIT<br/>score, achieved_at, version, replayed = 0 반환"]
    end

    RET --> RED["composite 계산 → Redis Lua (5.3)<br/>version = 0이면 생략, 센티넬 없으면 버림<br/>제재 대상(제외 집합)이면 쓰지 않음 (D-75)<br/>BEST: ZADD GT(ASC는 LT), SUM: version 비교 후 ZADD<br/>(바뀌지 않은 값은 GT·version 비교로 무시됨)"]
    RP --> RED
    RED -- "실패 시 L1 재시도 (6.1)<br/>그래도 실패하면 리컨실러가 맞춤 (6.2)" --> OK["성공 응답"]
    OK & XN & X0 & X1 & X2 & X3 & X4 -.-> HIST["제출 이력 기록 (로그 DB, 4.5)<br/>모든 결과, result_code 포함<br/>실패해도 응답에 영향 없음"]
```

- **시각:** `achieved_at`, `updated_at`은 MySQL `UTC_TIMESTAMP(3)`이며 세션 시간대와 무관한 UTC다([D-66](02_DECISIONS.md#d-66)). 게임 서버나 Redis 시각을 쓰지 않는다 (4.1).
- **값이 그대로면 아무것도 갱신하지 않는다:** BEST에서 기록이 같거나 나쁠 때, SUM에서 0점에 음수 증분이 들어올 때는 `version`, `achieved_at`, `updated_at`이 바뀌지 않는다 (2.3). 그래서 리컨실러의 `updated_at` 스캔에도 잡히지 않는다.
- **ASC 정렬:** BEST의 "더 좋은 기록"은 더 작은 값이다 (4.3).
- **Redis 반영 실패:** 응답은 성공으로 나간다. MySQL이 원장이고, 리컨실러가 `ranking_entry.updated_at` 변경분으로 Redis를 다시 맞춘다.
- **재전송:** 재전송 응답도 현재 entry 상태를 돌려주므로 Redis 반영을 다시 시도할 수 있다. version 비교로 오래된 값은 무시된다 ([D-43](02_DECISIONS.md#d-43)).
- **제출 이력:** 인증·형식 검사를 통과한 제출은 결과와 무관하게 모두 로그 DB에 남는다. 메인 트랜잭션과 묶지 않으며, 기록에 실패하면 앱 로그 파일에 남기고 넘어간다 (4.5, [D-48](02_DECISIONS.md#d-48)).
