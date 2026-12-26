# Podium DE — 설계

## 1. 개요

### <a id="s-1-1"></a>1.1 목적

게임 프로젝트에 시즌 기반 랭킹과 정산, 보상 전달을 제공하는 범용 랭킹 플랫폼.

- 스코어는 의미 없는 정수로 취급한다. 타임어택, 획득 점수, 포인트 등은 랭킹 정의(갱신 규칙, 정렬 방향, 범위)의 조합으로 표현한다.
- 랭킹 서버는 게임 도메인을 알지 않는다. 보상은 `reward_code`만 판정하며, 실제 지급은 게임 서버가 담당한다.

### <a id="s-1-2"></a>1.2 배포 모델

**싱글테넌트, 프로젝트별 독립 배포 (Dedicated Edition).**

- 설치본 하나가 게임 프로젝트 하나를 담당한다.
- 테넌트 식별자(`project_id` 등)는 두지 않는다.
- 설치본 내부에는 여러 랭킹이 존재할 수 있으며, 각 랭킹은 독립된 시즌 일정을 갖는다.

### <a id="s-1-3"></a>1.3 기술 스택

| 구성 | 버전 | 역할 |
| --- | --- | --- |
| Node.js | 22 LTS | API, 스케줄러 |
| Fastify | 5 | HTTP 서버, 요청 스키마 검증, Swagger 문서 |
| node-redis | 5 | Redis 클라이언트 (클러스터, Lua) |
| MySQL | 8.4 | 원장. 모든 DB 로직은 Stored Procedure |
| Redis | 7.4 | 실시간 랭킹 (MySQL의 투영) |

프로세스(S2S API, 워커, 관리 API+운영 웹)와 저장소(Redis, MySQL 메인·로그 DB)의 archify 다이어그램: [diagrams/architecture.html](https://trisakion0500.github.io/podium-de/diagrams/architecture.html) (브라우저에서 열기, 원본 `diagrams/architecture.json`). 프로세스나 저장소 연결을 바꾸면 이 그림도 고친다.

### <a id="s-1-4"></a>1.4 명명 규칙

| 대상 | 표기 |
| --- | --- |
| 제품명 | Podium DE |
| DB 스키마 | `podium_de` |
| 저장소, 패키지, 이미지, 호스트명 | `podium-de` |

### <a id="s-1-5"></a>1.5 핵심 원칙

1. **MySQL이 원장이고 Redis는 투영이다.** Redis 값은 MySQL 행 하나와 랭킹 정의만으로 결정적으로 계산된다. 따라서 Redis는 언제든 재구축할 수 있다.
2. **상태 전이는 시각과 실제 상태로 판단한다.** 마감, 정산 시작, 검수 종료는 잡이 돌았는지가 아니라 시각으로 결정한다. 각 단계는 DB의 실제 상태를 읽어 다음 할 일을 정하므로, 다시 실행해도 결과가 같다.
3. **유저 행동에 의존하는 진행 조건을 두지 않는다.** 데이터 이동과 정리는 시스템이 스스로 진행시킬 수 있는 조건만 사용한다.
4. **자동으로 해결되지 않으면 알린다.** 재시도로 풀리지 않는 상태는 멈추고 알림을 보낸다. 파괴적 작업은 검증 실패 시 실행하지 않는다.
5. **운영 테이블에서 무거운 작업을 하지 않는다.** 운영 테이블의 DDL은 메타데이터 수준으로 제한하고, 대량 읽기·쓰기는 분리된 테이블에서 수행한다.

### <a id="s-1-6"></a>1.6 용어

문서 전체에서 쓰는 용어는 [00_GLOSSARY](00_GLOSSARY.md)에 모았다.

### <a id="s-1-7"></a>1.7 규모 목표

**설치본 하나당 MAU 100만을 목표로 한다 ([D-61](02_DECISIONS.md#d-61)).** 이를 넘는 대형 게임은 이 구조를 그대로 늘리지 않고 별도로 구축한다.

| 항목 | 목표 | 산정 |
| --- | --- | --- |
| MAU | 100만 | — |
| DAU | 20만 | MAU의 20% |
| 제출 평균 | 약 46건/초 | DAU × 1인 하루 20회 ÷ 86,400 |
| 제출 피크 | 약 460건/초 | 평균의 10배 (D-02와 같은 배수, 이벤트 시작 직후 몰림 포함) |
| 시즌 참가자 | 최대 100만 | 랭킹 하나에 MAU 전원이 참가하는 경우 |
| Redis 메모리 | 랭킹·시즌 하나에 BEST 약 90MB, SUM 약 140MB. 재구축 중에는 그 시즌만 약 2배 | 100만 명 실측: BEST 약 95바이트/명, SUM 약 148바이트/명 (version HASH 포함) |
| 재구축 시간 | 시즌 하나에 BEST 약 6초, SUM 약 11초. 그동안 그 시즌 순위는 조회할 수 없다(2007) | 100만 명 로컬 실측 (BEST 약 16만 행/초, SUM 약 8.8만 행/초) |

- **여유:** 부하 테스트에서 API 2대로 2,300건/초(목표 피크의 약 5배)를 처리했다 ([06_LOAD_TEST](06_LOAD_TEST.md)). 운영 권장은 API 2대(1대 안정 한계 1,500건/초, N+1)다.
- **Redis 운영 조건 (규모와 무관):**
  - `maxmemory-policy noeviction`. 축출 정책이 있으면 메모리가 모자랄 때 라이브 순위표를 조용히 지운다. 센티넬이 남아 있으면 조회가 2007이 아니라 비거나 일부만 남은 순위를 정상처럼 돌려준다. `noeviction`이면 쓰기가 오류로 실패하고, 반영 실패와 복구 실패가 로그로 드러난다.
  - `maxmemory`는 진행 중인 모든 시즌 키의 합에, 가장 큰 시즌 하나만큼(재구축 여유)을 더한 값 이상으로 둔다.
  - 큰 키 삭제는 코드가 `UNLINK`로 한다(재구축 교체·임시 키 정리·정산 후 시즌 키 삭제). 동기 삭제는 100만 명 키에서 Redis 전체를 약 200ms 멈췄다.
- **목표를 넘을 때 다시 볼 것 (별도 구축의 출발점):**
  - MySQL 쓰기 분할 (단일 주 DB의 쓰기 한계)
  - Redis 복제 필수 (재구축이 길어지는 만큼 순위를 조회할 수 없는 시간(2007)도 길어짐)
  - 재구축 병렬화
  - 1시간 1회 건수 점검([6.4](#s-6-4)) 방식
  - 정산(7장)의 대량 UPDATE 시간

---

## 2. 랭킹 정의

관리자가 등록한다.

### <a id="s-2-1"></a>2.1 ranking_definition

```sql
CREATE TABLE `ranking_definition` (
    `ranking_id`            INT             UNSIGNED               NOT NULL    AUTO_INCREMENT  COMMENT '랭킹 ID (1부터)',
    `ranking_code`          VARCHAR(64)     COLLATE utf8mb4_bin    NOT NULL                    COMMENT '랭킹 코드 (게임 서버 식별용, 대소문자 구분)',
    `ranking_name`          VARCHAR(128)                           NOT NULL                    COMMENT '랭킹 이름',
    `status`                TINYINT         UNSIGNED               NOT NULL                    COMMENT '상태 (1:ACTIVE 운영, 2:PAUSED 일시 중지, 3:ENDED 종료 — ACTIVE가 아니면 제출 거부) [codes.RankingStatus]',
    `update_rule`           TINYINT         UNSIGNED               NOT NULL                    COMMENT '갱신 규칙, 등록 후 불변 (1:BEST 최고 기록, 2:SUM 부호 있는 증분 누적, 3:LATEST 최신 값 — 2차 범위, 등록 거부) [codes.UpdateRule]',
    `sort_order`            TINYINT         UNSIGNED               NOT NULL                    COMMENT '정렬 방향, 등록 후 불변 (1:DESC 큰 값이 위, 2:ASC 작은 값이 위) [codes.SortOrder]',
    `score_max`             BIGINT          UNSIGNED               NOT NULL                    COMMENT '스코어 허용 상한이자 비트 예산 기준',
    `time_unit`             TINYINT         UNSIGNED               NOT NULL                    COMMENT '동점 처리(먼저 달성한 쪽이 위) 시간 단위, 등록 후 불변 (1:MS 밀리초, 2:SEC 초, 3:MIN 분, 4:DAY 일) [codes.TimeUnit]',
    `time_bits`             TINYINT         UNSIGNED               NOT NULL                    COMMENT 'composite score의 시간 비트 수 (등록 시 53 − bits(score_max), 불변)',
    `timezone`              VARCHAR(64)                            NOT NULL                    COMMENT '시즌 경계 계산 기준 시간대 (예: Asia/Seoul)',
    `start_at`              DATETIME(3)                            NOT NULL                    COMMENT '랭킹 시작 시각 (UTC)',
    `end_at`                DATETIME(3)                                        DEFAULT NULL    COMMENT '랭킹 종료 시각 (UTC, NULL:영구 랭킹)',
    `cycle_type`            TINYINT         UNSIGNED               NOT NULL                    COMMENT '시즌 주기 (0:NONE 반복 없음 — end_at 있으면 단일 시즌, 없으면 영구, 1:DAILY, 2:WEEKLY, 3:MONTHLY — timezone 기준 달력 경계, 4:FIXED start_at부터 cycle_value초 고정 길이) [codes.CycleType]',
    `cycle_value`           INT             UNSIGNED                           DEFAULT NULL    COMMENT '고정 주기 길이 (초, cycle_type=FIXED일 때만)',
    `settle_delay`          INT             UNSIGNED               NOT NULL                    COMMENT '시즌 종료 → 정산 시작 유예 (초)',
    `wait_period`           INT             UNSIGNED               NOT NULL    DEFAULT 0       COMMENT '시즌 종료 → 다음 시즌 시작 대기 (초)',
    `review_period`         INT             UNSIGNED               NOT NULL                    COMMENT '검수 기간 (초)',
    `top_size`              SMALLINT        UNSIGNED               NOT NULL    DEFAULT 100     COMMENT 'ranking_season_top에 영구 보관할 시즌별 상위 인원',
    `history_retention`     INT             UNSIGNED               NOT NULL                    COMMENT '시즌별 백업 테이블 보관 기간 (일)',
    `max_delta`             BIGINT          UNSIGNED                           DEFAULT NULL    COMMENT 'SUM 1회 최대 증분 (NULL:제한 없음)',
    `max_submit_per_min`    INT             UNSIGNED                           DEFAULT NULL    COMMENT '멤버별 분당 최대 제출 수 (NULL:제한 없음)',
    `suspicion_config`      JSON                                               DEFAULT NULL    COMMENT '어뷰징 탐지 규칙별 가중치, 보상 보류 임계치',
    `created_at`            DATETIME(3)                            NOT NULL                    COMMENT '등록 시각 (UTC)',
    `updated_at`            DATETIME(3)                            NOT NULL                    COMMENT '수정 시각 (UTC)',
    PRIMARY KEY (`ranking_id`),
    UNIQUE KEY `uk_ranking_code` (`ranking_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='랭킹 정의';
```

### <a id="s-2-2"></a>2.2 순위 규칙

| 필드 | 의미 |
| --- | --- |
| `update_rule` | 값을 어떻게 갱신하는가 |
| `sort_order` | 큰 값이 위인가(DESC), 작은 값이 위인가(ASC) |
| `score_max` | 허용 범위이자 비트 예산의 기준 |
| `time_unit` | 동점 처리(먼저 달성한 쪽이 위)에 쓰는 시간 단위 |

순위 규칙은 등록 후 변경할 수 없다. 변경이 필요하면 새 랭킹을 등록한다.

### <a id="s-2-3"></a>2.3 갱신 규칙

| 규칙 | 게임 서버 입력 | 계산 | Redis 반영 | 비고 |
| --- | --- | --- | --- | --- |
| BEST | 이번 기록 | `GREATEST(score, 입력)` | `ZADD GT` (ASC는 `LT`) | 최고 기록 |
| SUM | 부호 있는 증분 | `GREATEST(score + 입력, 0)` | version Lua | 멱등 키 필수 |
| LATEST | 현재 값 + 소스 시퀀스(게임 서버가 매기는 증가 번호) | 시퀀스가 클 때만 덮어씀 | version Lua | 2차 범위 |

- 값이 실제로 바뀌지 않으면 `version`, `achieved_at`, `updated_at`을 갱신하지 않는다. (예: 0점에서 음수 증분)
- SUM 결과가 `score_max`를 넘으면 거부한다. 거부 사유는 멱등 키 행의 `rejected` 컬럼과 제출 이력에 남긴다.
- SUM 첫 제출의 증분이 0 이하면 entry 행을 만들지 않고 로그에만 남긴다. 0점 유저가 참가자 수와 PERCENT 구간 계산에 섞이지 않게 한다. 응답은 성공(`RESULT 0`)이며 `score = 0`, `version = 0`, `achieved_at = NULL`이다. 앱은 `version = 0`이면 Redis 반영을 건너뛴다 ([D-32](02_DECISIONS.md#d-32)).
- LATEST는 코드(3)만 정의하고, 구현 전까지 등록을 거부한다.

| 랭킹 예시 | 규칙 | 정렬 |
| --- | --- | --- |
| 스테이지 최고 점수 | BEST | DESC |
| 타임어택 최단 기록 | BEST | ASC |
| 이벤트 포인트, 누적 처치 수 | SUM | DESC |
| PvP 트로피, 레이팅 | SUM (음수 증분) | DESC |
| 전투력, 레벨 | LATEST | DESC |

### <a id="s-2-4"></a>2.4 비트 예산

Redis ZSET score(double)는 2^53까지 정수를 정확히 표현한다. 이를 점수 비트와 시간 비트로 나눈다.

```text
bits(score_max) + time_bits ≤ 53
검증: bits(score_max) + bits(최대 시즌 길이 / time_unit) ≤ 53
저장: time_bits = 53 − bits(score_max)
```

- MONTHLY는 가장 긴 달(31일)로 계산한다. 시간 비트는 가장 긴 시즌도 담아야 해서다. 반대로 정산 기간 검증([2.7](#s-2-7))은 가장 짧은 달(28일)로 본다. 31일은 비트를 세는 값일 뿐이고, 시즌 경계는 달력으로 정한다([3.3](#s-3-3)). 1일 0시에 시작하면 매달 1일 0시에 끊겨 말일까지가 그 달 시즌이다.
- 영구 랭킹은 최소 30년을 커버하도록 계산한다.
- 예산을 초과하면 등록을 거부한다.
- 남는 비트를 모두 시간에 준다. 그러면 `end_at`을 늘리거나 영구로 바꿀 때 여유가 가장 크다. 수정 때는 저장된 `time_bits`로 `최대 시즌 길이 / time_unit < 2^time_bits`인지 다시 본다 ([D-81](02_DECISIONS.md#d-81)).

| time_unit | 커버 기간 | 필요 비트 | score_max 상한 |
| --- | --- | --- | --- |
| SEC | 1년 | 25 | 약 2.68억 |
| SEC | 3개월 | 23 | 약 10.7억 |
| MS | 1개월 | 32 | 약 209만 |
| MIN | 약 63년 | 25 | 약 2.68억 |
| DAY | 약 89년 | 15 | 약 2,750억 |

시즌 주기별 `score_max` 상한 (DAILY 1일, WEEKLY 7일, MONTHLY 31일 기준):

| time_unit | DAILY | WEEKLY | MONTHLY |
| --- | --- | --- | --- |
| MS | 약 6,710만 | 약 838만 | 약 209만 |
| SEC | 약 687억 | 약 85.9억 | 약 21억 |
| MIN | 약 4.4조 | 약 5,497억 | 약 1,374억 |

- 시간 단위가 거칠수록 점수 범위가 넓어지는 대신, 같은 단위 안의 동점은 멤버 사전순이 된다([5.2](#s-5-2)).
- 1억 점까지 받아야 하면 대부분 SEC로 충분하다(시즌 약 2년까지).

스코어는 정수만 받는다. 소수 값은 게임 서버가 스케일을 곱해 정수로 보낸다.

### <a id="s-2-5"></a>2.5 랭킹 유형

| 조건 | 유형 | 정산 / 보상 / 아카이브 |
| --- | --- | --- |
| `cycle_type ≠ NONE` | 시즌 랭킹 | 있음 |
| `cycle_type = NONE`, `end_at` 있음 | 이벤트 랭킹 (단일 시즌) | 있음 |
| `cycle_type = NONE`, `end_at` NULL | 영구 랭킹 | 없음 |

- 시즌 랭킹에 `end_at`이 있으면 그 시각까지만 시즌을 만든다. 예: 하루 이벤트를 8시간 주기(`FIXED`, 28800)로 두면 시즌 3개가 각각 정산·보상된다.

### <a id="s-2-6"></a>2.6 보상 구간

```sql
CREATE TABLE `ranking_reward_tier` (
    `ranking_id`     INT            UNSIGNED               NOT NULL        COMMENT '랭킹 ID (ranking_definition, FK 없음)',
    `tier_no`        SMALLINT       UNSIGNED               NOT NULL        COMMENT '구간 번호 (랭킹 안에서 유일)',
    `range_type`     TINYINT        UNSIGNED               NOT NULL        COMMENT '구간 기준 (1:RANK 순위, 2:PERCENT 제재 제외 참가자 수 대비 백분율) [codes.RangeType]',
    `range_from`     INT            UNSIGNED               NOT NULL        COMMENT '구간 시작 (포함)',
    `range_to`       INT            UNSIGNED               NOT NULL        COMMENT '구간 끝 (포함)',
    `reward_code`    VARCHAR(64)    COLLATE utf8mb4_bin    NOT NULL        COMMENT '보상 코드 (게임 서버가 해석, 대소문자 구분)',
    PRIMARY KEY (`ranking_id`, `tier_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='랭킹별 보상 구간';
```

- `reward_code`는 게임 서버가 해석하는 코드이며, 랭킹 서버는 의미를 알지 않는다.
- 확정 시작(REVIEW → FINALIZING) 시점의 구간을 시즌에 고정한다(`tier_snapshot`, [7.6](#s-7-6)).
- 한 행에 `reward_code` 하나만 둔다. 구간이 겹쳐도 보상은 하나다.
- **겹칠 때 우선순위:** RANK 구간이 PERCENT보다 먼저이고, 같은 종류끼리는 `tier_no`가 작은 쪽이다 ([D-69](02_DECISIONS.md#d-69)).
- PERCENT 구간은 제재 유저를 제외한 참가자 수 P 기준으로 계산한다.
  - **판정:** 내 앞 사람 비율 `(순위 − 1) / P`가 `[range_from − 1, range_to)`% 안이면 그 구간이다. 정수 비교 `(from−1)×P ≤ (순위−1)×100 < to×P`로 계산한다.
  - **인원:** "상위 t%" 누적 인원은 `ceil(P × t / 100)`이다. 경계에 걸친 1명을 포함하므로 t%보다 최대 1명 많을 수 있고, 적지는 않다.

    | P | 상위 1% | 상위 10% | 상위 50% |
    | --- | --- | --- | --- |
    | 1 | 1 | 1 | 1 |
    | 15 | 1 | 2 | 8 |
    | 100 | 1 | 10 | 50 |
    | 199 | 2 | 20 | 100 |
    | 1,001 | 11 | 101 | 501 |

  - **1위:** 앞 사람이 없어(0%) 참가자 수와 무관하게 첫 구간이다. 참가자가 적으면 중간 구간이 빌 수 있다(예: P=10이면 2\~10% 구간은 0명 — 2위는 앞 사람이 10%다).
  - **인접 구간:** `[1,10] [11,50]`처럼 맞붙은 구간은 빈틈이나 겹침 없이 순위를 나눈다(P 1\~5,000 전수 확인).
- **권장 구성:** 정확한 인원이 필요한 상위권(1위, 2\~3위, 4\~10위)은 RANK로, 그 아래는 PERCENT를 1%부터 둔다. RANK가 먼저 판정되므로 상위 10% 구간과 겹쳐도 상위권은 RANK 보상을 받는다.
- **보상 공백 경고:** 보상받는 순위 사이에 어느 구간에도 들지 않는 순위가 있으면 확정 때 경고 로그(`reward tiers leave ranks a..b without reward`)를 남긴다. 의도된 공백일 수 있어 막지는 않는다. 대표적인 실수는 RANK 1\~10위 + PERCENT 11%부터로, 11위부터 상위 10% 경계까지가 빈다. 검수 목록 API도 가순위 참가자 수(제재 전)와 지금 구간으로 계산한 예상 공백(`rewardGaps`)을 돌려주어, 운영 웹이 확정 전에 보여 준다. 구간은 확정 때 고정되므로 검수 중에 고치면 그 시즌에 반영된다.
- 백분율은 정수만 쓴다(0.1% 단위 불가). 등록과 구간 교체 때 `1 ≤ from ≤ to`, PERCENT는 `to ≤ 100`, `tier_no` 중복 없음, 100개 이하를 검증한다(2012).

### <a id="s-2-7"></a>2.7 등록 검증

검증은 관리 API(앱)가 한다. 시즌 경계 계산에 시간대가 필요해서다. 수정 때도 바뀐 뒤의 정의로 같은 검증을 한다.

- 비트 예산 ([2.4](#s-2-4)). 시즌 길이는 가장 긴 경우로 본다: DAILY 25시간, WEEKLY 7일 1시간, MONTHLY 31일 1시간(DST로 1시간 늘어나는 경우 포함), FIXED `cycle_value`초, 단일 시즌 `end_at − start_at`, 영구 30년 (2009)
- `start_at`은 지금 + 1분 이후여야 한다(등록, 시즌 일정 변경). 새 랭킹이 API의 정의 캐시(30초)에 올라가고, 시작 60초 전에 센티넬을 준비할 시간을 두기 위해서다. `end_at`이 있으면 `start_at`보다 뒤여야 한다 (2010)
- 시즌 일정을 앞에서부터 최대 100개 시험 계산한다. 시간대 이름 오류와 아래 MONTHLY 규칙 위반을 등록 시점에 막는다 (2010)
- MONTHLY는 timezone 기준 시작일이 1\~28일이어야 한다. 29·30·31일은 없는 달이 있어(평년 2월은 29일도 없음) 시작일이 그 달 말일로 당겨지면 이후 시즌이 모두 그 날로 밀린다(1/31 → 2/28 → 3/28). 그 시즌이 마지막 시즌이면(랭킹 `end_at`에서 잘려 다음 시즌이 없으면) 허용한다 — 단일 시즌 랭킹, 반복 랭킹의 마지막 시즌. `wait_period` 때문에 나중 시즌의 시작이 29일 이후로 밀리는 설정도 거부한다 ([D-67](02_DECISIONS.md#d-67))
  - 스케줄러도 같은 규칙으로 시즌 생성을 거부한다. 관리 API를 거치지 않고 DB에 직접 넣은 정의에 대비해서다. 그 랭킹은 시즌이 만들어지지 않고 오류 로그(`season plan skipped … starts after day 28`)가 프로세스당 한 번 남는다
- 단일 시즌 랭킹: 다음 시즌이 없어 `wait_period`를 쓰지 않는다
- `cycle_type = FIXED`이면 `cycle_value` 필수(1 이상), 그 외에는 NULL
- 시즌 랭킹: `정산 시작 지연 + review_period < 시즌 길이`가 아니면 거부한다(2011). 이전 시즌의 정산 대기와 검수가 다음 시즌 종료 전에 끝나야 정산이 밀리지 않는다. 시즌 길이는 DAILY 1일, WEEKLY 7일, MONTHLY 28일(가장 짧은 달), FIXED `cycle_value`초
  - 정산 시작 지연 = `max(settle_delay, 리컨실러 안전마진 + 리컨실러 실행 주기)`. 정산은 `settle_at`과 함께 리컨실러 동기화 시각이 `end_at + 안전마진`을 넘어야 시작하므로([7.1](#s-7-1), [6.2](#s-6-2)), `settle_delay`를 짧게 잡아도 이보다 일찍 시작하지 않는다
  - 안전마진과 실행 주기는 설정값이다. 짧은 주기로 테스트할 때는 이 값도 함께 줄인다
- `wait_period`는 제한하지 않는다. 시즌 사이의 공백이라 정산과 겹치지 않는다 (예: 7일 시즌을 한 달에 한 번)
- 최소 주기는 두지 않는다. 주기가 짧을수록 시즌마다 운영 테이블 파티션 DDL([11.1](#s-11-1))과 정산이 자주 일어난다
- 구현되지 않은 갱신 규칙(LATEST) 거부 (2001)
- `suspicion_config`는 [9.3](#s-9-3) 형식만 받는다 (2001)

### <a id="s-2-8"></a>2.8 등록 후 수정 (D-79)

| 묶음 | 컬럼 | 수정 | 반영 |
| --- | --- | --- | --- |
| 불변 | `ranking_code`, `update_rule`, `sort_order`, `score_max`, `time_unit` | 불가 (새 랭킹 등록) | — |
| 시즌 일정 | `timezone`, `start_at`, `cycle_type`, `cycle_value`, `wait_period` | 첫 시즌 시작 전까지 | 미리 만든 시즌을 지우고 다시 만듦 |
| 운영 값 | `ranking_name`, `max_delta`, `max_submit_per_min`, `suspicion_config`, `history_retention` | 언제든 | 바로 (API 캐시 30초, [D-56](02_DECISIONS.md#d-56)) |
| 단계 값 | `settle_delay`, `review_period`, `top_size`, 보상 구간 | 언제든 | 아직 그 단계에 들어가지 않은 시즌부터 (`settle_at`은 시즌 생성 때, `review_until`은 REVIEW 전이 때, `top_size`와 구간은 FINALIZING 때) |
| 랭킹 종료 | `end_at`, `status` | 아래 | 아래 |

- **시즌 일정:** 시즌이 하나라도 시작했으면(`start_at ≤ 지금`) 1503이다. 바꾸면 시즌 행을 모두 지우고 스케줄러가 다음 주기에 다시 만든다.
- 상태 거부(1503: 시작 뒤 일정 변경, ENDED 뒤 상태·일정·종료 변경, 이미 지난 `end_at` 변경)는 값 검증(2009\~2011)보다 먼저 판단한다. 고칠 값이 아니라 바꿀 수 없는 상태라서다.
- **늘리기:** `end_at`을 늦추거나 NULL로 바꾼다. 스케줄러가 시즌을 더 만든다.
  - 지금 `end_at`이 아직 지나지 않았을 때만 된다(지났으면 1503). 이미 끝난 랭킹을 늘리면 다음 시즌이 달력 경계가 아니라 옛 종료 시각에서 시작한다. 다시 열려면 새 랭킹을 등록한다.
  - 마지막 시즌이 옛 `end_at`에서 잘려 있었으면 새 정의로 그 시즌의 종료를 다시 계산한다(`settle_at`도 함께).
- **줄이기:** 지금 이후 어느 시각이든 된다(지난 시각은 1503). 그 시각이 걸친 시즌이 그 시각에 끝나는 마지막 시즌이 되고, 그 뒤 시즌은 행을 지운 뒤 빈 파티션을 지운다. 진행 중 시즌에 걸치면 조기 종료로, `end_at`과 `settle_at`을 다시 계산한다.
- **ENDED:** 되돌릴 수 없다. 진행 중 시즌은 원래 종료까지 가고(제출은 1102로 거부), SCHEDULED 시즌은 지운다. 이후 `status`, 시즌 일정, `end_at` 변경은 1503이다. 운영 값·단계 값·보상 구간은 남은 시즌 정산에 쓰이므로 계속 바꿀 수 있다.
- **PAUSED:** ACTIVE와 언제든 오간다. 바로 반영되고, PAUSED 동안 제출은 1102로 거부된다. 시즌은 시간대로 계속 만들어지고 정산된다([3.3](#s-3-3)).
- 검증에 쓰는 값(시즌 일정, `end_at`, `settle_delay`, `review_period`)을 바꾸면 바뀐 뒤의 정의로 등록 검증([2.7](#s-2-7))을 다시 한다. 이름·상태·운영 값만 바꾸면 검증하지 않는다. 검증 규칙이 생기기 전에 등록됐거나 설정이 바뀐 환경에서도 이름 변경과 종료는 되어야 한다.
- **스케줄러와 직렬화:** 수정은 스케줄러 락(`podium:schedule`)을 최대 3초 기다려 잡고 한다(못 잡으면 2013). 3초는 처리 제한 시간(`API_TIMEOUT_MS`, 기본 5초)보다 짧다. 그래야 시간 초과(2005)로 응답한 뒤에 수정이 반영되는 일이 없다. 락을 쥐고 있어 스케줄러가 시즌을 바꾸지 못하므로, 앱이 읽은 시즌으로 계산한 값이 SP 실행 때까지 유효하다. SP도 정의 행을 잠그고 상태 조건을 다시 본다.
- **지운 시즌의 정리:** 빈 파티션은 응답 뒤 관리 API가 스케줄러 락을 다시 잡고 `SP_PARTITION_DROP`으로 지운다. 파티션 DDL은 MDL을 기다릴 수 있어, 요청 안에서 하면 이미 커밋된 수정이 2005로 응답된다. 그사이 스케줄러가 같은 번호로 시즌을 다시 만들었으면 SP가 파티션 삭제를 거부해 그대로 둔다. 삭제에 실패하면 경고 로그만 남긴다. 남은 파티션은 비어 있고, 같은 번호의 시즌을 다시 만들 때 재사용되므로 문제가 없다. 시작 60초 안쪽 시즌을 지우면 빈 센티넬 키가 남을 수 있다(랭킹 수정 경로는 Redis를 쓰지 않는다).
- **반영 시점:** API는 현재 시즌을 `end_at`과 30초 중 이른 쪽까지 캐시한다. 조기 종료는 최대 30초 뒤 조회에 보인다. 제출은 SP가 원장 시각으로 바로 거부한다(1103).
- "이번 시즌만 일찍 끝내고 랭킹은 계속"은 지원하지 않는다. 이후 시즌이 달력 경계에서 밀린다.

---

## 3. 시즌

### <a id="s-3-1"></a>3.1 ranking_season

스케줄러가 정의를 기준으로 자동 생성한다.

```sql
CREATE TABLE `ranking_season` (
    `ranking_id`           INT             UNSIGNED    NOT NULL                    COMMENT '랭킹 ID (ranking_definition, FK 없음)',
    `season_no`            INT             UNSIGNED    NOT NULL                    COMMENT '시즌 번호 (랭킹 안에서 1부터)',
    `start_at`             DATETIME(3)                 NOT NULL                    COMMENT '시즌 시작 시각 (UTC, 포함)',
    `end_at`               DATETIME(3)                 NOT NULL                    COMMENT '시즌 종료 시각 (UTC, 미포함)',
    `settle_at`            DATETIME(3)                 NOT NULL                    COMMENT '정산 시작 하한 시각 (UTC, end_at + settle_delay)',
    `review_until`         DATETIME(3)                             DEFAULT NULL    COMMENT '검수 종료 시각 (UTC, 정산 결과 생성 후 확정)',
    `status`               TINYINT         UNSIGNED    NOT NULL                    COMMENT '상태, 진행 순서대로 증가 (1:SCHEDULED 예정, 2:OPEN 적재, 3:CLOSED 적재 차단, 4:SETTLING 가순위 생성, 5:REVIEW 검수, 6:FINALIZING 확정, 7:DELIVERING 보상 전달, 8:SETTLED 완료) [codes.SeasonStatus]',
    `review_hold`          TINYINT(1)                  NOT NULL    DEFAULT 0       COMMENT '검수 보류 (1:보류 — 해제 전까지 확정하지 않음, 0:없음)',
    `participant_count`    INT             UNSIGNED                DEFAULT NULL    COMMENT '제재 제외 후 확정 참가자 수 (FINALIZING에서 기록)',
    `tier_snapshot`        JSON                                    DEFAULT NULL    COMMENT '정산 시 적용된 보상 구간 스냅샷',
    `settled_at`           DATETIME(3)                             DEFAULT NULL    COMMENT '정산 완료(SETTLED) 시각 (UTC)',
    `forced_by`            INT             UNSIGNED                DEFAULT NULL    COMMENT 'DELIVERING 강제 종료한 관리자 계정 ID (NULL:정상 종료, FK 없음) — 남은 PENDING은 그대로 백업으로 분리됨',
    `forced_reason`        VARCHAR(255)                            DEFAULT NULL    COMMENT 'DELIVERING 강제 종료 사유',
    PRIMARY KEY (`ranking_id`, `season_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='랭킹별 시즌';
```

### <a id="s-3-2"></a>3.2 시즌 일정

```text
[시즌 N 기간] ── end_at ──[wait_period]── [시즌 N+1 기간] ...
                    └─[settle_delay]─▶ 정산 시작 (다음 시즌과 병렬)
```

- 시간은 UTC로 저장하고, 경계 계산만 `timezone` 기준으로 한다.
- 정산은 시즌 사이에 끼우지 않는다. 다음 시즌은 `end_at + wait_period`에 시작하고, 정산은 병렬로 진행된다.

### <a id="s-3-3"></a>3.3 자동 생성

- **유지 개수:** 워커 스케줄러(`SCHEDULER_INTERVAL_MS`, 기본 5초)가 랭킹마다 시즌을 미리 만든다. 시즌이 없으면 시즌 1부터 만든다.
  - 단일 시즌·영구 랭킹(`cycle_type = NONE`): 시즌 1 하나뿐이다.
  - 반복 랭킹(`cycle_type ≠ NONE`): 끝나지 않은 시즌(진행 중 + 예정)을 3개로 유지한다. 랭킹 `end_at`이 있으면 그때까지만 만든다. 시간 창(예: 24시간)이 아니라 개수로 두는 것은 짧은 FIXED 주기에서 시즌과 파티션이 수백 개로 늘지 않게 하기 위해서다(파티션 상한 8192) ([D-63](02_DECISIONS.md#d-63)).
- **등록 시:** 등록은 정의와 보상 구간만 넣고, 시즌 1은 스케줄러가 다음 주기에 만든다. `start_at`이 지금 + 1분 이후라 늦지 않다 ([D-81](02_DECISIONS.md#d-81)).
- **추가:** `SP_INSERT_SEASON`으로 멱등하게 추가한다. 같은 번호가 있으면 성공으로 보고, 번호가 이어지고 앞 시즌 종료 이후에 시작할 때만 넣는다.
- **경계 계산:** 앱이 timezone 기준으로 계산해 UTC로 넘긴다. MySQL `CONVERT_TZ`는 설치마다 시간대 테이블 적재가 필요하다 ([D-62](02_DECISIONS.md#d-62)).
  - 시즌 1은 랭킹 `start_at`에 시작하고, 이후 시즌은 앞 시즌 `end_at + wait_period`에 시작한다.
  - 길이: DAILY·WEEKLY·MONTHLY는 timezone 벽시계로 하루·7일·한 달이다. DST가 바뀌는 날도 같은 벽시계 시각(예: 자정)에서 끊긴다. FIXED는 `cycle_value`초다.
  - WEEKLY의 요일은 `start_at`의 요일이다.
  - MONTHLY 시작일은 1\~28일만 허용한다([2.7](#s-2-7), [D-67](02_DECISIONS.md#d-67)). 마지막 시즌만 다음 달에 같은 날이 없을 때 그 달 말일까지로 하고, 랭킹 `end_at`에서 잘린다.
  - 랭킹 `end_at`이 있으면 마지막 시즌을 그 시각에서 자른다. 영구 랭킹의 시즌 `end_at`은 `9999-12-31`이다.
  - ENDED 랭킹은 새 시즌을 만들지 않는다. PAUSED는 시간이 흐르므로 계속 만든다.
- **지나간 시즌(반복 랭킹):** 만들 시점에 이미 끝난 시즌도 번호를 이어 만든다. 워커가 시즌 2개 길이보다 오래 멈췄거나, 랭킹 `start_at`을 과거로 등록한 경우다. 시즌 번호가 달력 주기와 맞아야 게임 서버가 계산한 번호와 같다.
  - 행만 만들고 파티션은 만들지 않는다. 제출이 시각 검사로 막혀 행이 들어올 수 없어서다. 다음 상태 전이에서 바로 CLOSED가 되고 빈 시즌으로 정산된다([8.6](#s-8-6)).
  - 개수 제한은 두지 않는다. 관리 API는 과거 `start_at`을 거부한다([2.7](#s-2-7)). 직접 넣은 정의의 실수는 넣은 사람의 책임이다. 실수해도 늘어나는 것은 그 랭킹의 시즌 행과 빈 정산뿐이고, 공유 테이블의 파티션은 늘지 않는다 ([D-63](02_DECISIONS.md#d-63)).
- **시즌 행 생성 시:** 아직 끝나지 않은 시즌이면 `(ranking_id, season_no)` 파티션을 `ranking_entry`, `ranking_submit_key`에 추가한다. 행 INSERT와 파티션 DDL은 한 트랜잭션이 될 수 없어, 그 사이에 워커가 죽으면 다음 주기가 빠진 파티션을 채운다(아직 끝나지 않은 시즌 대상). 파티션 없이 끝난 시즌은 그동안의 제출이 실패했으므로 빈 시즌이다. 시작 60초 안쪽인데 파티션이 없으면 경고 로그를 남긴다.
- **OPEN 전이 시:** Redis는 다루지 않는다. 센티넬은 복구 잡이 `start_at` 60초 전부터 미리 설정한다 ([5.3](#s-5-3), [D-60](02_DECISIONS.md#d-60)).

### <a id="s-3-4"></a>3.4 관리자 수정 범위

시즌 하나의 일정을 직접 고치지 않는다. 시즌 일정은 항상 랭킹 정의로 계산한다. 연장·조기 종료·종료는 랭킹 `end_at`과 `status`로 한다([2.8](#s-2-8), [D-79](02_DECISIONS.md#d-79)). 시즌에 대한 GM 조작은 검수 보류·조기 확정([7.5](#s-7-5))과 DELIVERING 강제 종료([7.7](#s-7-7))뿐이다.

### <a id="s-3-5"></a>3.5 상태 흐름

```text
SCHEDULED ──start_at──▶ OPEN ──end_at──▶ CLOSED ──settle_at + 확인──▶ SETTLING
  ──▶ REVIEW ──review_until (검수 보류 없음)──▶ FINALIZING ──▶ DELIVERING ──▶ SETTLED
```

시즌 상태 전이의 archify 다이어그램(workflow 형식, 전이 주체별 레인과 예외 경로): [diagrams/season-status.html](https://trisakion0500.github.io/podium-de/diagrams/season-status.html) (브라우저에서 열기, 원본 `diagrams/season-status.json`). 상태나 전이 조건을 바꾸면 이 그림도 고친다.

| 상태 | 내용 |
| --- | --- |
| OPEN | 스코어 적재 |
| CLOSED | 적재 차단 (시각 검사로 보장) |
| SETTLING | entry 파티션을 작업 테이블로 꺼내 가순위 생성 후 되돌림 |
| REVIEW | 검수. 제재 반영 가능, 지급 없음 |
| FINALIZING | 제재 제외, 순위 재부여, 보상 판정, 시즌 Top N 적재 |
| DELIVERING | 게임 서버가 보상 목록 수신 및 ack |
| SETTLED | 전달 완료 (모든 PENDING ack, 또는 GM 강제 종료) |

**쓰기 차단은 상태가 아니라 시각으로 한다.** SP가 `UTC_TIMESTAMP(3)`이 `[start_at, end_at)` 안인지 직접 검사한다. 상태 전이 잡이 늦어도 마감은 정확하다.

SCHEDULED → OPEN → CLOSED 전이는 스케줄러가 시각만 보고 일괄로 한다(`SP_ADVANCE_SEASON_STATUS`). 닫기를 먼저 하므로, 워커가 시즌 내내 멈췄다면 SCHEDULED에서 바로 CLOSED로 간다. OPEN 전이에 딸린 작업이 없어 잃는 것이 없다.

CLOSED → SETTLING → REVIEW → FINALIZING → DELIVERING은 정산 잡([7.1](#s-7-1)\~[7.6](#s-7-6)), DELIVERING → SETTLED는 전달 잡([7.7](#s-7-7), [D-70](02_DECISIONS.md#d-70))이 넘긴다.

---

## 4. 스코어 적재

### <a id="s-4-1"></a>4.1 흐름

```text
게임 서버 ──x-api-key──▶ API  (memberId, value, seasonNo, requestId, meta?)
  1. 제출 빈도 검사 (Redis, 초과 시 2006 — Redis 장애 시 통과)
  2. SP_SUBMIT_SCORE
       랭킹 상태 검사 (ACTIVE)
       시즌 검사: seasonNo = 현재 OPEN 시즌 (시각 기준)
       멱등 키 확인 (해당 시즌의 ranking_submit_key)
       하드 검증 (범위, max_delta, score_max)
       규칙 적용 upsert
       멱등 키 기록 (같은 트랜잭션)
       결과 반환 (RESULT, season_no, season_start_at, score, achieved_at, version, replayed)
  3. composite 계산 → Redis 반영 (실패해도 응답은 성공, version = 0이면 생략)
  4. 제출 이력 기록 → 로그 DB (인증·형식 검사를 통과한 요청의 모든 결과, 실패해도 응답에 영향 없음, 4.5)
```

**시즌 번호는 필수다.** 게임 서버는 플레이 시작 시점의 시즌 번호를 기억해 제출 시 함께 보낸다.

API는 랭킹 정의(순위 규칙, `max_submit_per_min`)를 메모리에 두고 30초마다 다시 읽는다([D-56](02_DECISIONS.md#d-56)). 빈도 검사가 SP보다 먼저이고, composite 계산과 순위 조회에도 순위 규칙이 필요하기 때문이다. 캐시에 없는 랭킹은 SP를 부르지 않고 1101로 거부한다. 새 랭킹은 최대 30초 뒤부터 제출을 받는다.

- 전달받은 시즌이 현재 OPEN 시즌과 다르면 `SEASON_MISMATCH`로 거부한다.
- `wait_period = 0`이면 시즌 N 종료 직후 N+1이 바로 열린다. 시즌 번호가 없으면 시즌 N에서 시작한 플레이가 N+1에 반영된다. 시즌 번호 검사로 이를 막는다.
- 과거 시즌 번호는 시각 검사에서 거부되므로 조작할 수 없다.

| 결과 | 조건 |
| --- | --- |
| 성공 | 반영됨 (`replayed = 0`) |
| 재전송 | 같은 `requestId`, 같은 내용 → 현재 entry 상태 반환 (`replayed = 1`) |
| `RANKING_INACTIVE` | 랭킹 상태가 ACTIVE 아님 |
| `SEASON_MISMATCH` | 시즌 불일치, 또는 재전송 시 해당 시즌 멱등 키가 이미 정리됨 |
| `IDEMPOTENCY_CONFLICT` | 같은 `requestId`, 다른 내용 |
| 하드 검증 거부 | 범위 초과, `max_delta` 초과, SUM 결과 `score_max` 초과 |

멱등 키는 반영 성공과 하드 검증 거부만 기록한다. 하드 검증 거부는 `rejected`와 함께 기록하며, 같은 키로 재전송되면 같은 거부를 반환한다. 시즌 밖 제출, `SEASON_MISMATCH` 등은 멱등 키 없이 결과 코드만 반환한다. 제출 이력(로그 DB)에는 인증과 요청 형식 검사를 통과한 제출을 결과와 무관하게 모두 남긴다. 인증 실패(2002, 2003)와 형식 오류(2001)는 앱 로그의 요청·응답 줄로만 남는다.

- "같은 내용"은 `member_id`와 `input_value`가 같다는 뜻이다. `meta`는 맥락 정보라 비교하지 않는다.

- `achieved_at`은 MySQL 마스터의 `UTC_TIMESTAMP(3)`으로 기록한다. Redis나 게임 서버 시각을 사용하지 않는다.
- 모든 시각은 UTC다. SP는 현재 시각을 세션 시간대와 무관한 `UTC_TIMESTAMP(3)`으로 만든다 — 앱 풀이 아닌 클라이언트(Workbench, 운영 도구)가 SP를 불러도 UTC로 기록된다. 앱 풀은 세션 `time_zone`도 `+00:00`으로 고정하고, 컬럼은 세션 변환이 없는 `DATETIME`만 쓴다. 시즌 경계만 랭킹 `timezone`으로 계산해 UTC로 저장한다([3.3](#s-3-3)).
- 앱 프로세스도 시작 시 `TZ=UTC`로 고정해 로그 시각과 날짜별 로그 파일 회전이 UTC다([D-66](02_DECISIONS.md#d-66)).
- 세션 시간대를 따르지 않고 서버 시스템 시간대로 나오는 시스템 뷰 값(`information_schema.INNODB_TRX.trx_started`)만 `CONVERT_TZ(x, 'SYSTEM', '+00:00')`로 바꿔 비교한다. 다른 시각에 CONVERT_TZ를 쓰면 이중 변환이 되고, 이름 시간대(`Asia/Seoul`)는 시간대 테이블 없이 NULL이다 ([D-66](02_DECISIONS.md#d-66)).

### <a id="s-4-2"></a>4.2 ranking_entry

```sql
CREATE TABLE `ranking_entry` (
    `ranking_id`       INT            UNSIGNED               NOT NULL                    COMMENT '랭킹 ID (ranking_definition, FK 없음 — 파티션 테이블은 FK 불가)',
    `season_no`        INT            UNSIGNED               NOT NULL                    COMMENT '시즌 번호 (ranking_season)',
    `member_id`        VARCHAR(64)    COLLATE utf8mb4_bin    NOT NULL                    COMMENT '멤버 ID (게임 서버 식별자, 대소문자 구분)',
    `score`            BIGINT         UNSIGNED               NOT NULL                    COMMENT '스코어 (진행 중 현재 값, 마감 후 최종 값)',
    `achieved_at`      DATETIME(3)                           NOT NULL                    COMMENT '현재 스코어 달성 시각 (UTC, MySQL NOW(3)) — 동점 시 먼저 달성한 쪽이 위',
    `version`          INT            UNSIGNED               NOT NULL    DEFAULT 1       COMMENT '값 변경 버전 (실제로 바뀔 때만 증가, Redis 반영 순서 비교용)',
    `source_seq`       BIGINT         UNSIGNED                           DEFAULT NULL    COMMENT '게임 서버 소스 시퀀스 (LATEST 전용, 2차 범위)',
    `updated_at`       DATETIME(3)                           NOT NULL                    COMMENT '값 변경 시각 (UTC, 실제로 바뀔 때만 갱신) — 리컨실러 워터마크 스캔 기준',
    `final_rank`       INT            UNSIGNED                           DEFAULT NULL    COMMENT '순위 (SETTLING 가순위, FINALIZING 확정. NULL:미산정 또는 제재 제외)',
    `reward_code`      VARCHAR(64)    COLLATE utf8mb4_bin                DEFAULT NULL    COMMENT '판정된 보상 코드 (NULL:미판정 또는 구간 밖, 대소문자 구분)',
    `reward_status`    TINYINT        UNSIGNED               NOT NULL    DEFAULT 0       COMMENT '보상 상태 (0:NONE 미판정 또는 구간 밖, 1:PENDING 전달 전, 2:DELIVERED 게임 서버 ack 완료, 3:REJECTED 제재로 미지급) [codes.RewardStatus]',
    `reward_held`      TINYINT(1)                            NOT NULL    DEFAULT 0       COMMENT '보상 보류 (1:어뷰징 포인트 임계치 초과로 보류, 0:없음)',
    `sanctioned`       TINYINT(1)                            NOT NULL    DEFAULT 0       COMMENT '제재 표시 (1:제재됨, 0:없음) — 보상 상태와 별개',
    `delivered_at`     DATETIME(3)                                       DEFAULT NULL    COMMENT '보상 전달 ack 시각 (UTC)',
    PRIMARY KEY (`ranking_id`, `season_no`, `member_id`),
    KEY `ix_updated_at` (`ranking_id`, `season_no`, `updated_at`),
    KEY `ix_final_rank` (`ranking_id`, `season_no`, `final_rank`),
    KEY `ix_reward_status` (`ranking_id`, `season_no`, `reward_status`, `member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='시즌별 멤버 스코어와 정산 결과 (운영 테이블, 시즌 파티션)'
PARTITION BY LIST COLUMNS (`ranking_id`, `season_no`) (
    PARTITION `p_init` VALUES IN ((0, 0))
);
```

- `reward_held`는 쓰지 않는다(항상 0, [D-77](02_DECISIONS.md#d-77)).
- 시즌의 스코어와 정산 결과를 한 행에 둔다. 결과 컬럼(`final_rank`\~`delivered_at`)은 진행 중에는 비어 있고, 정산 단계에서 채운다 ([7.3](#s-7-3)\~[7.7](#s-7-7), [D-49](02_DECISIONS.md#d-49)).
- 시즌 데이터는 결과가 백업으로 분리될 때(자기 시즌과 다음 시즌 모두 SETTLED, 마지막 시즌은 자기 시즌 SETTLED)까지 보관한다 ([8.2](#s-8-2)).
- 제출이 결과 컬럼을 건드리지 않으므로 결과 인덱스(`ix_final_rank`, `ix_reward_status`)는 신규 멤버 INSERT 때만 비용이 든다.
- LIST 파티션 테이블은 생성 시 파티션이 최소 하나 필요하므로 `p_init ((0,0))`을 둔다. `ranking_id`는 1부터 시작한다. `ranking_submit_key`도 동일하다.
- 정의되지 않은 `(ranking_id, season_no)`는 INSERT 시 에러가 발생한다. 잘못된 파티션에 조용히 들어가는 것을 방지한다.

### <a id="s-4-3"></a>4.3 BEST upsert

```sql
INSERT INTO ranking_entry
  (ranking_id, season_no, member_id, score, achieved_at, version, updated_at)
VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3), 1, UTC_TIMESTAMP(3)) AS n
ON DUPLICATE KEY UPDATE
  achieved_at = IF(n.score > ranking_entry.score, n.achieved_at, ranking_entry.achieved_at),
  version     = IF(n.score > ranking_entry.score, ranking_entry.version + 1, ranking_entry.version),
  updated_at  = IF(n.score > ranking_entry.score, n.updated_at, ranking_entry.updated_at),
  score       = GREATEST(ranking_entry.score, n.score);   -- 반드시 마지막
```

ODKU는 왼쪽부터 평가된다. 앞의 `IF`들이 갱신 전 `score`와 비교해야 하므로 `score`를 마지막에 둔다. ASC 정렬이면 비교 방향을 반대로 한다.

### <a id="s-4-4"></a>4.4 ranking_submit_key

멱등 키 확인 전용이다. 반영과 같은 트랜잭션에서 기록해야 하므로 메인 DB에 둔다. 제출 이력은 로그 DB에 따로 남긴다 ([4.5](#s-4-5), [D-48](02_DECISIONS.md#d-48)).

```sql
CREATE TABLE `ranking_submit_key` (
    `ranking_id`     INT            UNSIGNED               NOT NULL                    COMMENT '랭킹 ID (ranking_definition, FK 없음 — 파티션 테이블은 FK 불가)',
    `season_no`      INT            UNSIGNED               NOT NULL                    COMMENT '시즌 번호 (제출 요청의 seasonNo)',
    `request_id`     VARCHAR(64)    COLLATE utf8mb4_bin    NOT NULL                    COMMENT '멱등 키 (게임 서버 requestId, 대소문자 구분)',
    `member_id`      VARCHAR(64)    COLLATE utf8mb4_bin    NOT NULL                    COMMENT '멤버 ID (같은 내용 비교, 검수 목록, 대소문자 구분)',
    `input_value`    BIGINT                                NOT NULL                    COMMENT '입력 값 (같은 내용 비교, BEST:이번 기록, SUM:부호 있는 증분)',
    `rejected`       VARCHAR(32)                                       DEFAULT NULL    COMMENT '하드 검증 거부 사유 (NULL:반영됨) — 재전송 시 같은 거부 반환, 검수 목록',
    `created_at`     DATETIME(3)                           NOT NULL                    COMMENT '처리 시각 (UTC)',
    PRIMARY KEY (`ranking_id`, `season_no`, `request_id`),
    KEY `ix_member_id` (`ranking_id`, `season_no`, `member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='제출 멱등 키 (시즌 파티션)'
PARTITION BY LIST COLUMNS (`ranking_id`, `season_no`) (
    PARTITION `p_init` VALUES IN ((0, 0))
);
```

- 멱등 키 조회는 전달받은 `season_no`의 파티션에서 한다.
- 같은 `request_id`가 같은 내용으로 오면 반영하지 않고 **현재 entry 상태**를 반환하며, 다른 내용이면 `IDEMPOTENCY_CONFLICT`로 거부한다.
- 재전송 응답이 처리 당시 결과가 아니라 현재 상태인 이유: 앱은 응답으로 Redis를 반영하므로, 최신 행이어야 version 비교가 맞게 동작한다.
- `meta`, `result_score` 같은 이력 컬럼은 두지 않는다. 행을 작게 유지하는 것이 이 테이블을 분리한 목적이다.
- 이 테이블의 행은 검수 근거(`rejected`)로 쓰이므로 시즌이 SETTLED가 될 때까지 유지한다.

### <a id="s-4-5"></a>4.5 log_ranking_submit (로그 DB)

인증과 요청 형식 검사를 통과한 모든 제출 요청의 처리 결과 이력이다. 감사, 어뷰징 조사, 장애 조사에 쓴다. 로그 DB `podium_de_log`에 둔다.

```sql
CREATE TABLE `log_ranking_submit` (
    `log_ranking_submit_id`    BIGINT         UNSIGNED               NOT NULL    AUTO_INCREMENT    COMMENT '로그 ID',
    `created_at`               DATETIME(3)                           NOT NULL                      COMMENT '기록 시각 (UTC, 로그 DB 시각) — 파티션 키',
    `ranking_id`               INT            UNSIGNED               NOT NULL                      COMMENT '랭킹 ID (메인 DB ranking_definition, FK 없음 — 물리 분리 DB)',
    `season_no`                INT            UNSIGNED               NOT NULL                      COMMENT '요청의 seasonNo',
    `request_id`               VARCHAR(64)    COLLATE utf8mb4_bin    NOT NULL                      COMMENT '멱등 키 (게임 서버 requestId, 대소문자 구분)',
    `member_id`                VARCHAR(64)    COLLATE utf8mb4_bin    NOT NULL                      COMMENT '멤버 ID (대소문자 구분)',
    `input_value`              BIGINT                                NOT NULL                      COMMENT '입력 값 (BEST:이번 기록, SUM:부호 있는 증분)',
    `result_code`              INT            UNSIGNED               NOT NULL                      COMMENT '처리 결과 (0:성공, 그 외 API 결과 코드)',
    `rejected`                 VARCHAR(32)                                       DEFAULT NULL      COMMENT '하드 검증 거부 사유',
    `replayed`                 TINYINT(1)                            NOT NULL    DEFAULT 0         COMMENT '재전송 여부 (1:재전송, 0:최초)',
    `result_score`             BIGINT         UNSIGNED                           DEFAULT NULL      COMMENT '처리 후 스코어 (SP까지 간 경우)',
    `version`                  INT            UNSIGNED                           DEFAULT NULL      COMMENT '처리 후 entry version (SP까지 간 경우)',
    `meta`                     JSON                                              DEFAULT NULL      COMMENT '게임 서버 맥락 (매치 ID 등, 해석하지 않음)',
    PRIMARY KEY (`log_ranking_submit_id`, `created_at`),
    KEY `ix_member_id` (`ranking_id`, `member_id`, `created_at`),
    KEY `ix_request_id` (`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='제출 처리 이력 (로그 DB, 일 단위 파티션)'
PARTITION BY RANGE COLUMNS (`created_at`) (
    PARTITION `p_max` VALUES LESS THAN (MAXVALUE)
);
```

- 앱이 응답을 만든 뒤 로그 DB 전용 커넥션 풀로 `SP_INSERT_LOG_RANKING_SUBMIT`을 호출해 기록한다. 메인 트랜잭션과 묶지 않으며, 실패해도 응답과 재시도에 영향이 없다 (개발 컨벤션 7장). 실패하면 앱 로그 파일에 같은 내용을 한 줄 남긴다. 이 로그 줄은 요청 로그와 같은 민감 키 마스킹과 5000자 자르기를 거친다(`meta`가 게임 서버가 보낸 임의 값이라서다). DB에는 `meta`를 원본 그대로 저장한다.
- 정상 종료 시 진행 중인 적재가 끝나기를 기다린 뒤 로그 DB 풀을 닫는다. 응답은 나갔지만 아직 커넥션을 받지 못한 적재가 풀 종료로 유실되지 않게 한다.
- 인증 실패와 형식 오류는 남기지 않는다. 형식 오류는 NOT NULL 컬럼(`member_id`, `request_id` 등)을 채울 수 없는 경우가 있고, 인증 실패는 아직 제출로 볼 수 없다. 둘 다 앱 로그의 요청·응답 줄에 남는다.
- 제출 바디는 16KB로 제한한다. `meta`가 해석 없이 그대로 쌓이므로 기본값(1MiB)보다 작게 둔다.
- 보관은 시즌과 무관하게 날짜 기준이다(`LOG_RETENTION_DAYS`). 워커의 로그 정리 잡이 앞으로 며칠의 일 파티션을 `p_max`에서 떼어 미리 만들고(`SP_LOG_PARTITION_ADD`), 보관 기간이 지난 일 파티션을 월 테이블로 옮긴다(`SP_LOG_PARTITION_ARCHIVE`). 날짜는 SP가 DB 시각으로 계산한다(`created_at`과 같은 기준). `LOG_RETENTION_DAYS`는 1 이상이어야 한다. 0을 "무제한"으로 넣으면 오늘을 뺀 로그가 모두 운영 테이블에서 빠져 월 테이블로 옮겨지므로 설정과 SP 양쪽에서 거부한다.
  - 잡은 1시간마다 `GET_LOCK('podium:log-cleanup')`으로 한 워커에서만 돈다. 하루 한 번이면 되지만, 실패나 워커 정지 뒤에 하루를 기다리지 않고 따라잡기 위해서다. 할 일이 없으면 SP를 세 번 부르고 끝나므로 1시간마다 돌아도 부담이 적다.
  - 일 파티션은 오늘 + 7일까지 미리 만든다. 성공하면 `job_state`(`job_name = 'log_cleanup'`)의 `last_run_at`을 남긴다.
  - 첫 실행(일 파티션 없음)은 `p_max`의 가장 오래된 행 날짜부터 만든다. 맨 앞 파티션은 하한이 없어, 오늘부터 만들면 그 이전 행이 섞여 월 테이블에서 다른 날 파티션에 놓인다.
  - 정체 감시는 별도 잡이 10분마다 `GET_LOCK('podium:stall-watch')`으로 돈다(백업 분리 잡과 함께 본다, [11.4](#s-11-4)). 정리 잡 자신은 멈추면 경고를 남길 수 없기 때문이다. 마지막 성공이 3시간(정리 주기의 3배)을 넘으면 한 번 경고하고, 풀리면 한 번 알린다. 성공 기록이 없으면 프로세스 가동 3시간 뒤부터 정체로 본다.
- `p_max`는 안전망이다. 정리 잡이 멈춰도 INSERT가 실패하지 않는다. `p_max`에 행이 쌓이면 정리 잡 이상으로 보고 알린다 ([11.4](#s-11-4)).
- 장기 보관: 보관 기간이 지난 일 파티션은 DROP하지 않고 월 테이블로 옮긴다.
  - 월 테이블 `log_ranking_submit_YYYYMM`은 운영 테이블과 구조와 일 경계가 같다. 그 달의 일 파티션을 처음 옮길 때 만든다.
  - 옮기기는 EXCHANGE 두 번이다: 운영 일 파티션 → 빈 교환 테이블(`log_ranking_submit_xchg`) → 월 테이블의 같은 날 파티션 → 빈 운영 파티션 DROP. 두 번째는 경계가 같으므로 `WITHOUT VALIDATION`을 쓴다. 행을 복사하지 않아 크기와 무관하게 바로 끝난다.
  - 호출당 하루를 옮긴다. 교환 테이블은 쓸 때마다 운영 테이블에서 만들고 다 쓰면 지운다(남겨 두면 스키마 변경 뒤 첫 교환이 실패한다).
  - 교환은 맞바꾸기라 다시 하면 되돌아간다. 상태를 보고 이어서 한다: 교환 테이블에 행이 있으면 월 테이블 교환부터, 비어 있으면 지우고 처음부터, 운영 파티션이 비었으면 DROP만.
  - 월 테이블의 그날 파티션이 비어 있지 않았으면(사람이 건드림) 교환 테이블을 지우지 않고 오류로 멈춘다. 데이터는 남는다.
  - 일 파티션을 월 파티션 하나로 합치지 않는다. 합치려면 한 달 치를 복사해야 한다. 물리적으로는 하루 단위로 두고, 백업·삭제는 월 테이블 단위로 한다.
  - 이득: 백업(덤프, `.ibd` 복사)과 큰 파일 삭제가 월 테이블에만 락을 건다. 운영 테이블의 INSERT는 막히지 않는다.
  - 월 테이블은 그 달이 `LOG_ARCHIVE_MONTHS`(기본 12개월)보다 오래되면 로그 정리 잡이 DROP한다(`SP_LOG_ARCHIVE_DROP`, 호출당 하나). 기준은 데이터 날짜다(N=12, 오늘이 2026-10-16이면 `202509` 이전을 지운다). 이름이 `log_ranking_submit_` + `YYYYMM`(01\~12월)인 테이블만 대상이다. 월 단위라 데이터는 최대 한 달 더 남는다. 장기 보관이 필요하면 설치 환경의 백업 절차가 그 전에 덤프한다.
  - `LOG_ARCHIVE_MONTHS`는 1 이상이어야 하고, 운영 보관 기간보다 짧으면(`LOG_ARCHIVE_MONTHS × 28일 < LOG_RETENTION_DAYS`) 기동을 거부한다. 옮기자마자 지울 대상이 되는 설정 실수다.
  - 운영 테이블 스키마를 바꾸면 그 달 월 테이블과 구조가 달라 두 번째 EXCHANGE가 실패하고(데이터는 교환 테이블에 남음) 잡이 멈춘다. 운영자가 그 월 테이블의 이름을 바꾸거나 구조를 맞추면 다음 실행이 이어서 하고, 새 월 테이블은 새 구조로 만들어진다 (05_TROUBLESHOOTING).
- 조사 목적의 임의 조회는 이 테이블에서 한다. 메인 DB 운영 테이블에는 하지 않는다.
- 로그 DB에는 자기 `SP_EXEC_DDL`의 감사 로그용으로 `log_ddl_audit`를 하나 더 둔다. 구조는 메인과 같다 ([11.4](#s-11-4)). 감사 로그는 DDL을 실행한 DB에 기록해야 하고, 로그 DB는 별도 인스턴스일 수 있기 때문이다.

---

## 5. 실시간 랭킹 (Redis)

### <a id="s-5-1"></a>5.1 키

| 키 | 타입 | 용도 |
| --- | --- | --- |
| `rk:{rankingId}:s:{seasonNo}` | ZSET | 순위표 |
| `rk:{rankingId}:s:{seasonNo}:ver` | HASH | member별 version (SUM, LATEST) |
| `rk:{rankingId}:s:{seasonNo}:ready` | STRING | 쓰기 허용 센티넬 ([5.3](#s-5-3)). 값은 Redis가 MySQL을 어느 시각까지 따라잡았는지 나타내는 DB 시각 T(ms) ([6.2](#s-6-2)) |
| `rk:{rankingId}:rl:{memberId}` | STRING | 제출 빈도 카운터 (TTL로 자동 만료) |
| `rk:{rankingId}:s:{seasonNo}:sb` | HASH | 소프트 탐지 점수 기준선 (member → 점수:시각 ms, [9.2](#s-9-2)). 정산 때 함께 삭제 |
| `rk:{rankingId}:s:{seasonNo}:rb` | HASH | 소프트 탐지 순위 기준선 (member → 순위:시각 ms). 정산 때 함께 삭제 |
| `rk:{rankingId}:s:{seasonNo}:excl` | SET | 이 시즌 제재 멤버 ([7.8](#s-7-8), [D-75](02_DECISIONS.md#d-75)). 정산 때 다른 시즌 키와 함께 삭제 |
| `rk:{rankingId}:excl` | SET | 전 시즌 제재 멤버 (`season_no = 0`). 랭킹마다 하나, 지우지 않음 |

`{rankingId}` 해시태그로 한 랭킹의 키를 같은 클러스터 슬롯에 둔다. Lua 하나가 여러 키를 함께 다루려면 키가 같은 슬롯에 있어야 한다.

모든 키 앞에 `REDIS_KEY_PREFIX`(예: `ped:`)를 붙인다. Redis를 다른 서비스와 함께 쓸 때 키 충돌을 막는다. 예: `ped:rk:{1}:s:5`.

### <a id="s-5-2"></a>5.2 composite

```text
t = floor((achieved_at - season.start_at) / time_unit)
B = 2^time_bits

DESC: composite = score × B + (B − 1 − t)
ASC:  composite = score × B + t

디코드
DESC: score = floor(c / B),  t = (B − 1) − (c mod B)
ASC:  score = floor(c / B),  t = c mod B
```

- 같은 점수면 먼저 달성한 쪽이 위에 온다.
- 순위는 모두 고유하다. 같은 시간 단위 안에서 같은 점수가 나오면 Redis가 member 사전순(DESC 조회 시 역순)으로 정렬한다.
- 정산의 최종 순위도 같은 시간 슬롯과 member 순서로 정렬한다 ([7.3](#s-7-3), [D-57](02_DECISIONS.md#d-57)).
- 계산 결과가 2^53 이상이면 앱은 예외로 처리하고 Redis에 쓰지 않는다. 정밀도를 잃은 값은 동점 순서를 소리 없이 틀리게 하기 때문이다. 제출 응답은 성공(원장 반영)이며 리컨실러가 따라잡는다. 정상이라면 등록 시 비트 예산 검증([2.4](#s-2-4))이 이 상황을 막는다.

### <a id="s-5-3"></a>5.3 반영 경로

모든 반영은 Lua로 하며, **센티넬(`:ready`)이 있을 때만 쓴다.**

| 규칙 | 반영 |
| --- | --- |
| BEST | 센티넬 확인 → `ZADD key GT CH composite member` (ASC는 `LT`) |
| SUM, LATEST | 센티넬 확인 → version 비교 → `ZADD` |

두 경로 모두 센티넬 확인 다음에 제외 집합(`:excl`, 그 시즌과 전 시즌)을 확인해, 제재 멤버면 쓰지 않는다([7.8](#s-7-8)).

BEST는 더 좋은 기록일수록 composite가 DESC면 커지고 ASC면 작아지므로, `GT`(ASC는 `LT`)가 늦게 도착한 이전 값을 거부한다. 같은 점수를 나중에 다시 달성하면 composite가 더 나쁜 값이 되어 `GT`(ASC는 `LT`)가 거부하므로, 원래 달성 시각이 유지된다.

```lua
-- version Lua
-- KEYS[1] = rk:{id}:s:{n}, KEYS[2] = rk:{id}:s:{n}:ver, KEYS[3] = rk:{id}:s:{n}:ready
-- ARGV: member, composite, version, allowEqual ('1': 리컨실러, 같은 version도 씀 — 6.2)
if redis.call('EXISTS', KEYS[3]) == 0 then return -1 end
local cur = tonumber(redis.call('HGET', KEYS[2], ARGV[1]) or '0')
local v = tonumber(ARGV[3])
if v < cur or (v == cur and ARGV[4] ~= '1') then return 0 end
redis.call('HSET', KEYS[2], ARGV[1], v)
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[1])
return 1
```

SUM 랭킹은 증분 부호와 무관하게 항상 version 경로를 사용한다. `GT` 경로는 version HASH를 갱신하지 않으므로, 두 경로를 섞으면 version 비교가 틀어진다.

**센티넬 조건이 필요한 이유:** 반영 재시도가 정산의 시즌 키 삭제보다 늦게 도착하면 지운 키가 멤버 몇 명으로 되살아나고, 아무도 지우지 않아 메모리에 남는다. API 인스턴스가 많을수록 확률이 커진다. 센티넬이 없으면 반영을 버리며, 정산은 MySQL 기준이므로 손실이 없다.

- 센티넬은 복구 잡이 설정한다([D-60](02_DECISIONS.md#d-60)). 시즌은 `start_at` 60초 전부터 복구 잡의 대상이 되고, 센티넬이 없으면 재구축([6.3](#s-6-3))한다. 시작 전 시즌은 비어 있어 센티넬 설정만 하므로 시작 시각에 순위표가 열려 있다. 시작 전 제출은 SP가 시각으로 거부한다(1103).
- 재구축([6.3](#s-6-3)) 중에도 센티넬이 없으므로 라이브 키 반영은 버려지며, 재구축의 따라잡기 단계가 반영한다.

### <a id="s-5-4"></a>5.4 조회

| 패턴 | DESC | ASC |
| --- | --- | --- |
| 상위 페이징 | `ZRANGE key off off+size-1 REV WITHSCORES` | `ZRANGE key off off+size-1 WITHSCORES` |
| 내 순위 | `ZREVRANK key member` + `ZSCORE key member` | `ZRANK key member` + `ZSCORE key member` |

- 순위 = 인덱스 + 1.
- 표시용 정보(닉네임 등)는 저장하지 않는다. 게임 서버가 조합한다.
- 상위 페이징과 내 순위는 Lua 스크립트 하나로 읽는다(`top?memberId=`). 스크립트 하나로 실행되므로 센티넬 확인과 두 조회가 같은 시점의 값을 읽는다.
- 센티넬이 없거나(준비 전 — 워커 정지·시즌 행 지연, 재구축 중) Redis를 쓸 수 없으면 2007(503)으로 응답한다. 일부만 찬 순위표를 내보내지 않는다.
- 조회할 시즌은 API가 랭킹별로 `SP_GET_CURRENT_SEASON`으로 읽어 `end_at`과 30초 중 이른 쪽까지 메모리에 둔다([D-58](02_DECISIONS.md#d-58)). 30초는 조기 종료([2.8](#s-2-8))를 반영하기 위한 상한이다. 현재 시즌은 제출과 같이 시각으로 정한다.
- 응답 행은 순위, `memberId`, 스코어다. 달성 시각은 composite에 time_unit 단위로 내림되어 있어 내보내지 않는다.
- 순위표에 없는 멤버는 오류가 아니라 `rank: null`이다.

### <a id="s-5-5"></a>5.5 영속화

- 기본값 RDB 스냅샷. 설정으로 끌 수 있다.
- AOF는 사용하지 않는다. MySQL이 원장이므로 영속화는 재시작 후 재구축 시간 단축 용도뿐이다.
- RDB 스냅샷으로 복원되면 센티넬도 함께 돌아오므로 재구축하지 않고, 스냅샷 이후 유실분은 L2가 센티넬 값부터 다시 읽어 메운다([6.2](#s-6-2)).

### <a id="s-5-6"></a>5.6 시즌 키 삭제

가순위 생성([7.3](#s-7-3))이 끝나면 해당 시즌 키를 삭제한다. 센티넬, ZSET, version HASH, 시즌 제외 집합, 재구축 임시 키를 `UNLINK` 한 명령으로 지운다 — 한 명령이라 센티넬만 남거나 순위표만 남는 순간이 없고, 큰 ZSET은 백그라운드로 해제된다([1.7](#s-1-7)). 삭제 뒤 늦게 도착한 반영은 센티넬 확인 Lua가 버린다([5.3](#s-5-3)). 지난 시즌 조회는 `ranking_entry`의 `final_rank`로 처리한다.
키 삭제는 복구 잡과 같은 락(`podium:recovery`)을 잡고 한다. 재구축이 삭제 뒤에 센티넬을 되살리지 않게 하기 위해서다 ([D-60](02_DECISIONS.md#d-60)).
같은 락 안에서 시즌 상태를 SETTLING으로 바꾸는 커밋을 키 삭제보다 먼저 한다. 복구 잡은 SETTLING 이후 시즌을 대상에서 빼므로, 삭제 뒤 다음 주기가 그 시즌을 다시 재구축하지 않는다.

---

## <a id="s-6"></a>6. 정합성과 자가 복구

### <a id="s-6-1"></a>6.1 L1 즉시 재시도

Redis 반영 실패 시 짧은 백오프로 재시도한다.

- 첫 시도는 응답 전에 한다. 제출 직후 순위 조회에 새 값이 보이게 하기 위해서다.
- 실패하면 응답을 막지 않고 백그라운드에서 2회(100ms, 400ms 후) 다시 시도한다. 끝내 실패하면 L2가 따라잡는다.
- 명령마다 제한 시간(`REDIS_TIMEOUT_MS`, 기본 500ms)을 건다 ([D-53](02_DECISIONS.md#d-53)).
- Redis 연결이 끊긴 동안은 시도하지 않는다. 요청마다 실패 로그를 남기는 대신 연결 상태가 바뀔 때만 남긴다.

### <a id="s-6-2"></a>6.2 L2 동기화 시각 차분 리컨실러

프로세스가 MySQL 커밋 직후 종료되면 실패 기록이 남지 않는다. 이를 MySQL 쪽 변경분 스캔으로 보완한다.

```text
매 N초 (RECOVERY_INTERVAL_MS, 기본 5초). 대상: start_at ≤ NOW + 60초, 상태 CLOSED 이하인 시즌 (D-60)
  센티넬 없음 → L3 재구축 (6.3)
  센티넬 있음 →
  0. 스캔 시작 시 DB 시각 T를 받는다
  1. updated_at > (min(동기화 시각, 센티넬 값) − 안전마진) 행을 (updated_at, member_id) 키셋 청크로 조회 (마스터)
  2. ranking_exclusion 대상 제외
  3. ZMSCORE로 Redis 현재 값 일괄 조회
  4. 계산한 composite와 다른 것만 반영 (5.3의 센티넬 확인 Lua)
  5. 센티넬 값 = T (센티넬이 있을 때만, SET XX), 동기화 시각 = T
```

- 센티넬 값은 Redis가 따라잡은 시각이다. RDB 스냅샷 복원이나 레플리카 페일오버로 Redis가 과거로 돌아가면 센티넬 값도 함께 돌아가므로, 동기화 시각보다 이른 그 값부터 다시 읽어 빠진 구간을 메운다.
- API 반영과 리컨실러가 같은 멤버를 동시에 쓰거나 같은 행을 다시 처리해도 결과가 같다. BEST는 `GT`/`LT`, SUM은 version 비교라 늦게 도착한 이전 값은 거부된다([5.3](#s-5-3)).
- 리컨실러는 SUM에서 같은 version도 다시 쓴다. MySQL에서 방금 읽은 현재 행이라 덮어도 맞고, version HASH만 남고 ZSET 멤버가 빠진 경우를 고칠 수 있다. 더 큰 version이 이미 있으면 거부된다.

- 안전마진은 최대 트랜잭션 시간보다 길게 잡는다 (`RECOVERY_MARGIN_SEC`, 기본 60초). `updated_at`은 문장을 실행한 시각인데 행은 커밋 뒤에야 보이므로, 스캔이 이미 지나간 시각의 행이 뒤늦게 나타날 수 있다. 안전마진은 이 차이를 메운다. `SP_SUBMIT_SCORE`는 락 대기를 문장마다 5초로 제한해 최대 트랜잭션 시간을 40초 안으로 묶는다.
- 동기화 시각은 앱 시각이 아니라 DB 시각 T로 기록한다. `updated_at`도 DB 시각이라 호스트 시계 차이가 끼지 않는다.
- 반드시 마스터에서 읽는다. 레플리카는 복제 지연이 안전마진을 넘으면 행을 놓친다.
- 동기화 시각은 `job_state.synced_at`(`job_name = 'reconciler'`)에 두고, `GET_LOCK('podium:recovery')`로 단일 실행을 보장한다.
- 1분마다 랭킹별로 제외 목록을 DB에서 읽어 제외 집합을 맞추고(`SADD`/`SREM`), 순위표에 남은 제재 멤버를 `ZREM`한다. Redis에만 남은 멤버(해제 때 Redis 실패)는 원장 값으로 다시 반영한다. Redis를 DB보다 먼저 읽는다 — 반대로 읽으면 그 사이 등록된 제재를 지운다([D-75](02_DECISIONS.md#d-75)).
- 같은 스캔에서 변경분 멤버를 대상으로 소프트 탐지([9.2](#s-9-2))를 한다. 재구축(L3)에서는 하지 않는다.
- 리컨실러도 라이브 키에 쓰므로 센티넬 확인 Lua를 사용한다. 그래야 정산의 키 삭제 후 키가 되살아나지 않는다. 예외는 재구축 따라잡기([6.3](#s-6-3))로, 센티넬과 무관한 임시 키에 쓴다.

### <a id="s-6-3"></a>6.3 L3 전체 재구축

Redis 유실(영속화를 끈 상태의 재시작, 페일오버 데이터 손실) 대응.

```text
감지: 대상 시즌(6.2)인데 rk:{id}:s:{n}:ready 센티넬 없음 (새로 열린 시즌 포함)
  0. 제외 집합(:excl)을 ranking_exclusion으로 다시 채움 (D-75)
  1. 임시 키 rk:{id}:s:{n}:rebuild(및 :rebuild:ver)에 MySQL 파티션을 PK 청크로 적재 (제외 대상 건너뜀)
  2. 재구축 시작 DB 시각 T − 안전마진부터 L2 방식으로 임시 키에 따라잡기
  3. Lua 하나로 교체: 임시 ZSET이 적재 수보다 작으면 거부 → 라이브 키 UNLINK → 임시 키 RENAME → 센티넬 = T (D-60)
```

- 교체 전 적재 수 검사는 재구축 도중 Redis가 재시작·페일오버돼 앞 청크를 잃은 임시 키를 라이브로 올리지 않기 위해서다. 거부되면 이번 주기를 실패로 끝내고, 센티넬이 없으므로 다음 주기에 처음부터 다시 재구축한다.

- 재구축 중 쓰기는 MySQL에 정상 적재되며 2단계와 이후 L2에서 반영된다.
- 청크마다 락 보유를 확인하고([11.3](#s-11-3)), 잃었으면 즉시 중단한다. 남은 임시 키는 다음 재구축이 시작할 때 `UNLINK`로 지운다 — 그 위에 쌓으면 그 사이 제외된 멤버가 섞인다.
- 기존 라이브 키는 `UNLINK`로 먼저 지운다. `RENAME`으로 덮어쓰면 동기 삭제라 큰 시즌에서 Redis가 멈춘다([1.7](#s-1-7)).
- 정산이 끝나 키를 삭제한 시즌(SETTLING 이후)은 재구축 대상이 아니다.
- 재구축 중 조회는 "집계 중"(2007)을 반환한다.

### <a id="s-6-4"></a>6.4 보조 점검

시즌마다 1시간에 1회 순위표 인원(`ZCARD`)과 MySQL `COUNT`(제외 대상 빼고)를 비교한다. `ZCARD`가 작으면 센티넬을 유지한 채 시즌 전체를 L2로 다시 훑어 채운다. 마지막 점검 시각은 `job_state`(`job_name = 'recovery_audit'`)의 `last_run_at`에 둔다.

- 재구축하지 않는 이유: 재구축 동안 조회가 2007로 막히고, composite를 계산할 수 없는 행이 있으면 재구축해도 다시 빠져 매번 반복된다. 또 점검 순간 아직 반영되지 않은 신규 멤버 때문에 잘못 감지해도, L2로 채우는 것이라 조회에 영향이 없다.
- `ZCARD`가 큰 경우는 보지 않는다. 점검 중 들어온 신규 멤버로 평소에도 조금 크다.
- 주기가 1시간인 이유: 하루보다 짧은 시즌도 여러 번 점검되게 한다. 점검은 `COUNT` 한 번이라 가볍다. 시즌이 1시간보다 짧은 랭킹이 생기면 시즌 길이에 맞춘다.
- 재구축이 끝나면 점검 시각도 기록한다. 방금 MySQL 기준으로 만든 순위표라, 새 시즌을 빈 채로 바로 점검하지 않는다.

### <a id="s-6-5"></a>6.5 이격 원인과 복구 경로

시스템이 만드는 이격은 모두 위 단계가 자동으로 메운다. L2는 5초마다 `동기화 시각 − 안전마진(60초)` 이후 변경분을 다시 읽는다. 최근에 생긴 이격은 이 구간 안에 있어 바로 메워진다. 워커 정지나 Redis 복원처럼 더 과거에 생긴 이격은 동기화 시각이나 센티넬 값이 그 시점에 머물러 있어, 읽기 시작점이 그만큼 앞당겨져 메워진다.

| 이격 원인 | 생기는 시점 | 복구 |
| --- | --- | --- |
| Redis 반영 실패, 프로세스 종료 | 커밋 직후 | L1 재시도, 실패하면 다음 L2 ([6.1](#s-6-1), [6.2](#s-6-2)) |
| 커밋 지연 | 최대 40초 (락 대기 5초 제한) | 안전마진 60초 안이라 L2 ([6.2](#s-6-2)) |
| 워커 정지 후 재개 | 동기화 시각도 그때 멈춤 | 재개 시 멈춘 시점부터 L2 |
| RDB 스냅샷 복원, 레플리카 페일오버 | 센티넬 값도 과거로 돌아감 | 센티넬 값부터 L2 ([6.2](#s-6-2)) |
| Redis 유실, 축출 | 센티넬도 사라짐 | L3 재구축 ([6.3](#s-6-3)) |
| 재구축 도중 Redis 재시작 | 임시 키 일부 유실 | 교체 거부, 다음 주기 재구축 ([6.3](#s-6-3)) |
| 멤버 누락 (원인 불명) | — | 1시간 점검 후 L2 전체 스캔 ([6.4](#s-6-4)) |

**자동으로 메우지 못하는 경우는 시스템 밖에서 생긴다.** 운영자가 Redis에 직접 쓰거나, 코드 결함이 이미 지나간 멤버의 값을 잘못 쓰면 이 구간 밖의 값이 틀어진다. 멤버 수는 같아 점검([6.4](#s-6-4))도 잡지 못하고, 그 멤버가 다시 바뀌거나 시즌이 재구축될 때까지 남는다. 대응은 [05_TROUBLESHOOTING 1.3](05_TROUBLESHOOTING.md)에 둔다.

---

## <a id="s-7"></a>7. 정산

### <a id="s-7-1"></a>7.1 정산 시작 조건

```text
NOW ≥ settle_at (= end_at + settle_delay)
AND information_schema.INNODB_TRX에 trx_started < end_at 인 트랜잭션 없음
AND 리컨실러 동기화 시각 > end_at + 안전마진
```

`settle_delay`는 마감 전에 시각 검사를 통과해 아직 처리 중인 요청의 커밋을 기다리는 여유 시간이다. 나머지 두 조건은 그 시간이 지난 뒤, 트랜잭션이 실제로 끝났고 리컨실러가 마감 시점까지 따라잡았는지 확인한다. (`INNODB_TRX` 조회는 `PROCESS` 권한 필요)

- `trx_started`는 서버 시스템 시간대로 나오므로 UTC로 바꿔 비교한다([4.1](#s-4-1), [D-66](02_DECISIONS.md#d-66)). `INNODB_TRX`는 InnoDB가 최대 0.1초 캐시한 값이라, 방금 끝난 트랜잭션이 보이면 다음 주기에 다시 본다.
- 세 조건은 `SP_START_SETTLING`이 보고, 만족하면 CLOSED → SETTLING을 조건부 UPDATE로 커밋한다. 아직이면 1009(settle_at 전)·1010(미종료 트랜잭션)·1011(동기화 시각 미달)을 돌려주고 잡은 다음 주기에 다시 본다. 1010·1011이 settle_at 뒤 5분 넘게 이어지면 경고 로그(`settling stalled`)를 남긴다.

### <a id="s-7-2"></a>7.2 늦은 제출

기본은 **엄격 마감**이다. `end_at` 이후 제출은 전부 거부한다. 전투 중 시즌이 종료되는 경우 반영되지 않을 수 있음을 공지한다.

다음 시즌이 바로 열려 있는 경우(`wait_period = 0`)에도 제출의 시즌 번호 검사([4.1](#s-4-1))로 이전 시즌 플레이가 다음 시즌에 반영되지 않는다.

### <a id="s-7-3"></a>7.3 SETTLING: 가순위 생성

워커 정산 잡이 `GET_LOCK('podium:settle')`으로 동시에 하나의 시즌만 처리한다. 시즌 생성·상태 전이(스케줄러)와 따로 돌아, 큰 시즌의 가순위가 길어도 시즌 생성이 밀리지 않는다. 대상은 settle_at이 지난 CLOSED, 진행 중인 SETTLING, 검수가 끝난(review_until 경과, 검수 보류 없음) REVIEW, 진행 중인 FINALIZING이다(settle_at 순, `SP_LIST_SETTLE_TARGET`). REVIEW 이후의 처리는 [7.6](#s-7-6)에서 다룬다. SETTLING에서는 시즌 파티션을 작업 테이블(`ranking_entry_settling`)로 꺼내 가순위를 매긴 뒤 같은 파티션으로 되돌린다. 행을 복사하지 않는다 ([D-49](02_DECISIONS.md#d-49)).

```text
1. ranking_entry.p_r{id}_s{n} ⇄ ranking_entry_settling   (EXCHANGE: 꺼내기, settling은 비어 있음)
2. ranking_entry_settling에 정렬 컬럼 settle_slot(가상)과 정렬 인덱스 추가
3. final_rank 가순위를 커서 청크로 UPDATE                  (정적 SP SP_UPDATE_SETTLING_RANK, SETTLE_CHUNK 기본 5000)
4. ranking_entry_settling의 정렬 인덱스와 settle_slot 제거
5. ranking_entry_settling ⇄ ranking_entry.p_r{id}_s{n}   (EXCHANGE WITHOUT VALIDATION: 되돌리기)
6. Redis 시즌 키 삭제 (복구 잡 락 안, 5.6)
7. REVIEW 전이, review_until = NOW + review_period       (SP_UPDATE_SEASON_REVIEW: final_rank NULL 행이 남으면 거부)
```

- SETTLING 커밋([7.1](#s-7-1))과 절차 6번의 키 삭제는 각각 복구 잡 락(`podium:recovery`)을 최대 30초 기다려 잡는다. 못 잡으면 다음 주기에 다시 한다.
- Redis가 끊긴 동안 정산 잡은 쉬어 간다. 키를 지우지 못한 채 REVIEW로 넘어가면 키가 메모리에 남는다. 같은 잡이라 Redis를 쓰지 않는 확정([7.6](#s-7-6))도 함께 쉰다.

- 1·2단계와 4·5단계는 `SP_SETTLING_EXCHANGE` 하나가 맡는다. 호출마다 실제 상태를 보고([8.6](#s-8-6)) 다음 단계만 실행하고, 단계를 반환한다(1: OUT 가순위 진행 중, 2: RETURNED 되돌림 완료). 잡은 OUT이면 3단계를 이어서 한 뒤 다시 호출하고, RETURNED면 절차 6번으로 간다.
- 정렬 인덱스와 `settle_slot`은 운영 테이블에 두지 않는다. 스코어 제출마다 쓰기 비용이 늘기 때문이다. EXCHANGE는 컬럼·인덱스까지 같아야 하므로 되돌리기 전에 둘 다 제거한다.
- 정렬 인덱스는 `(ranking_id, season_no)` 뒤에 정렬 키를 둔다. 이 두 컬럼을 앞에 두지 않으면, 시즌 조건을 걸러야 해서 옵티마이저가 PK로 읽은 뒤 따로 정렬(filesort)하는 계획을 고를 수 있어 느려진다.
- 동점 키는 `achieved_at`이 아니라 Redis composite([5.2](#s-5-2))와 같은 시간 슬롯이다 ([D-57](02_DECISIONS.md#d-57)). ms 그대로 비교하면 SEC 이상 랭킹에서 같은 슬롯 안의 동점자 순서가 Redis(`member_id` 순)와 달라져, 보이던 순위와 보상 순위가 어긋난다.
  `settle_slot = FLOOR(TIMESTAMPDIFF(MICROSECOND, <시즌 start_at>, achieved_at) / <time_unit의 µs>)` (가상 생성 컬럼)
  이 식에는 시즌 시작 시각이 상수로 들어가 시즌마다 식이 다르다. 함수 키 인덱스로 두면, 동적 SQL을 쓰지 않는 SP(정적 SP)는 시작 시각을 변수로만 쓸 수 있어 `ORDER BY` 식이 인덱스와 일치하지 않고 청크마다 정렬(filesort)이 일어난다. 가상 컬럼으로 두면 SP가 컬럼 이름만 참조하므로 인덱스를 탄다 ([D-65](02_DECISIONS.md#d-65)). 가상 컬럼 추가·삭제는 메타데이터 변경이고, 컬럼과 인덱스를 한 ALTER로 넣는다.
- 3단계는 커서 기반 청크로 짧은 트랜잭션을 반복한다. 단일 대형 UPDATE는 언두 증가, 복제 지연, 버퍼 풀 오염을 일으킨다.
- 5단계: 기본 EXCHANGE는 일반 테이블의 모든 행이 파티션 값에 맞는지 읽어서 확인한다. 수백만 행을 읽는 동안 운영 테이블 DDL이 길어지므로, PK 범위 조회 두 번(`(ranking_id, season_no)`보다 앞·뒤 행 존재 여부)으로 다른 시즌 행이 없음을 먼저 확인하고 `WITHOUT VALIDATION`으로 교환한다.
- 5단계가 끝나면 settling은 비어 있으므로 다시 만들 필요가 없다.
- 제출은 `UTC_TIMESTAMP(3) ∈ [start_at, end_at)` 검사([4.1](#s-4-1))로 막히고 정산은 `settle_at` 이후에 시작하므로, 되돌린 파티션에 늦은 쓰기가 들어오지 않는다.

```sql
UPDATE ranking_entry_settling s
  JOIN (SELECT ranking_id, season_no, member_id,
               :base_rank + ROW_NUMBER() OVER (ORDER BY score DESC, settle_slot ASC, member_id DESC) AS rn
          FROM (SELECT ranking_id, season_no, member_id, score, settle_slot
                  FROM ranking_entry_settling
                 WHERE <커서 이후>
                 ORDER BY score DESC, settle_slot ASC, member_id DESC
                 LIMIT 5000) c) t USING (ranking_id, season_no, member_id)
   SET s.final_rank = t.rn;
```

- `LIMIT`을 안쪽에 둔다. 윈도우 함수는 `LIMIT`보다 먼저 계산되므로, 같은 단계에 두면 청크마다 커서 이후 전체 행에 번호를 매겨 청크 수만큼 전체 정렬이 반복된다.
- 중단 후 재개 시 커서는 `MAX(final_rank)`인 행의 정렬 키, `:base_rank`는 그 값이다.

- 정렬 기준은 Redis 순서와 일치시킨다.
  - DESC: `score DESC, slot ASC, member_id DESC`
  - ASC: `score ASC, slot ASC, member_id ASC`
- 커서 조건은 정렬 방향이 섞여 있어 튜플 비교 대신 OR 조건으로 풀어 쓴다.

### <a id="s-7-4"></a>7.4 결과 컬럼

정산 결과는 별도 테이블 없이 `ranking_entry`의 결과 컬럼에 기록한다 ([4.2](#s-4-2), [D-49](02_DECISIONS.md#d-49)).

| 컬럼 | 채우는 단계 |
| --- | --- |
| `final_rank` | SETTLING 가순위, FINALIZING 확정 (제재 제외 시 NULL) |
| `sanctioned` | FINALIZING, 검수 후 제재 ([D-78](02_DECISIONS.md#d-78)) |
| `reward_code`, `reward_status` | FINALIZING 판정 |
| `delivered_at` | DELIVERING ack |

- 결과 컬럼 갱신은 `version`, `updated_at`을 바꾸지 않는다. 두 컬럼은 스코어 값의 변경만 나타내며, 바꾸면 리컨실러가 변경분으로 잡는다.

| reward_status | 의미 |
| --- | --- |
| NONE | 미판정(진행 중) 또는 보상 구간 밖 |
| PENDING | 대상, 전달 전 |
| DELIVERED | 게임 서버 ack 완료 |
| REJECTED | 제재로 미지급 (확정 시 제재 제외된 행 전부, [D-68](02_DECISIONS.md#d-68)) |

`sanctioned`는 보상 상태와 별개의 표시용 플래그다.

### <a id="s-7-5"></a>7.5 REVIEW: 검수

- `review_until`이 지나면 자동으로 FINALIZING으로 진행한다. GM 승인을 기다리지 않는다.
- GM 조작 ([D-64](02_DECISIONS.md#d-64), [D-82](02_DECISIONS.md#d-82)):
  - **보류:** `review_hold = 1`. 해제 전까지 확정하지 않는다. 해제할 때 `review_until`이 지났으면 지금으로 맞춘다.
  - **조기 확정:** 기간을 기다리지 않고 진행. `review_until = 지금` ([D-78](02_DECISIONS.md#d-78)). 보류 중이면 거부한다(1702). 먼저 해제한다.
- **장기 보류 알림:** 보류 중인 REVIEW 시즌의 `review_until`이 `REVIEW_HOLD_WARN_SEC`(기본 86400초)보다 오래 지나면 워커 전달 잡이 경고한다. 검수 기간 안의 보류는 보상을 아직 늦추지 않으므로 경고하지 않는다. 시작과 해소 때 로그를 한 번씩 남기고, 워커가 재시작하면 조건이 이어지는 시즌을 한 번 다시 경고한다.
- 검수 목록은 자동 생성한다: 보상 구간 내 유저 중 어뷰징 포인트 보유자, 하드 검증 위반 이력자. 포인트 내림차순으로 보여 준다.
  - REVIEW 시즌만 조회할 수 있다. 구간은 현재 `ranking_reward_tier`와 가순위로 판정한다. 제재로 순위가 당겨져 구간에 새로 들어오는 유저는 나오지 않는다.
- 어뷰징 판단은 검수 기간에 끝낸다. GM이 제재하면 확정 때 REJECTED, 두면 그대로 지급된다. 시간이 더 필요하면 보류(`review_hold`)로 연장한다. 확정 뒤 보상 보류는 없다 ([D-77](02_DECISIONS.md#d-77)).

### <a id="s-7-6"></a>7.6 FINALIZING: 확정

```text
1. ranking_exclusion 대상(review_until 전 등록) → final_rank NULL, sanctioned = 1
2. 나머지 순위 재부여 (청크)
3. participant_count 기록 (1단계와 같은 SP), tier_snapshot 고정 (REVIEW → FINALIZING 전이 때)
4. reward_code 판정, reward_status 설정 (NONE / PENDING / REJECTED) (2단계와 같은 문장)
5. ranking_season_top 적재 (상위 top_size)
6. DELIVERING 전이
```

- 2단계는 `ix_final_rank`의 가순위 순서로 커서 청크를 돈다. 가순위 순서가 곧 정렬 순서이므로 정렬 인덱스가 필요 없다. 새 순위는 가순위보다 크지 않아서, 커서(이미 확정한 순위 수) 이후 범위에 이미 처리한 행이 다시 나오지 않는다.
- 1단계 제재 행은 모두 `reward_status = REJECTED`로 둔다. 가순위로 구간 안이었는지는 보지 않는다 — 구간 판정은 제재 제외 참가자 수가 정해진 뒤라야 한다 ([D-68](02_DECISIONS.md#d-68)).
- 2·4단계는 한 문장으로 한다(`SP_UPDATE_FINAL_RANK`). 새 순위로 `tier_snapshot`을 RANK → PERCENT, 같은 종류는 `tier_no` 순으로 보고 처음 맞는 구간을 준다([2.6](#s-2-6)). PERCENT는 정수 비교로 계산한다. `/` 나눗셈은 DECIMAL이라 중간 정밀도(소수 약 9자리) 밖의 차이를 잃는다(실측 `CEIL(4000000001/4000000000) = 1`).
- 1단계 직후 잡이 참가자 수와 스냅샷만으로 구간별 순위 범위를 계산해, 보상 순위 사이 공백이 있으면 경고한다(DB를 훑지 않음). 경고는 시즌마다 워커 프로세스당 한 번이다(재시작하면 다시 남는다).
- 커서는 잡 메모리에만 둔다. 처리한 행은 1..커서, 남은 행은 가순위 그대로라 커서보다 크다. 중단되면 다음 실행이 제재 제외부터 한 바퀴 다시 돈다(멱등).
- `tier_snapshot`은 REVIEW → FINALIZING 전이와 같은 문장에서 고정한다(`SP_START_FINALIZING`). 그 뒤 구간을 고쳐도 이 시즌 판정은 바뀌지 않는다.
- 절차 5·6번은 한 트랜잭션이다(`SP_UPDATE_SEASON_DELIVERING`). 순위가 1..participant_count로 이어지지 않으면 거부한다(1015). 제재 제외 전에 순위 재부여를 부르면 그 SP도 1015다.
- REVIEW → FINALIZING 전이 조건(`review_until` 경과, `review_hold = 0`)은 정산 잡 목록과 전이 SP가 함께 본다. 조건이 맞지 않으면 SP가 1014를 돌려준다.
- 운영 테이블에서 처리하지만 끝난 시즌 파티션만 건드리며, 제출은 시각 검사로 이 파티션에 쓰지 않는다.

확정 이후 순위는 다시 매기지 않는다.

### <a id="s-7-7"></a>7.7 DELIVERING: 보상 전달

게임 서버가 페이지 단위로 가져가고 ack한다.

```text
1. GET  /v1/rankings/{id}/seasons/{n}/rewards?cursor=...   (PENDING)
2. 게임 서버 우편 발송 — (ranking_id, season_no, member_id)를 지급 멱등 키로 사용
3. POST /v1/rankings/{id}/seasons/{n}/rewards/ack          → DELIVERED
```

- 게임 서버는 주기 확인(`GET /v1/rewards/pending`)으로 DELIVERING에 들어간 시즌을 찾는다. "가져갈 목록이 생김"을 알리는 보상 준비 완료 웹훅은 2차 이후 범위다([12.2](#s-12-2)). 생기더라도 신호로만 쓰고, 유실에 대비해 주기 확인은 그대로 둔다 ([D-64](02_DECISIONS.md#d-64)).
- 수령 기간은 랭킹 서버에 두지 않는다. 우편 만료는 게임 서버 정책이다.
- PENDING이 모두 처리되면 SETTLED. 워커 전달 잡(`DELIVERY_INTERVAL_MS`, 기본 30초)이 남은 수 0인 시즌을 넘긴다(`SP_UPDATE_SEASON_SETTLED`). 보상 대상이 없는 시즌(빈 시즌, 구간 없음)도 이 경로로 끝난다 ([D-70](02_DECISIONS.md#d-70)).
- 결과·보상 API는 DELIVERING 전 시즌을 1003으로 거부한다. FINALIZING 중의 `final_rank`, `reward_status`는 아직 바뀌는 값이다.
- 전달이 끝나지 않은 시즌은 기한 없이 운영 테이블에 보관한다. 게임 서버가 장애에서 복구되면 `GET /v1/rewards/pending`으로 밀린 시즌을 찾아 오래된 것부터 가져간다. 보상 API는 운영 테이블만 읽으므로([D-23](02_DECISIONS.md#d-23)), SETTLED 전에는 `ranking_entry` 시즌 파티션을 백업으로 분리하지 않는다 ([8.2](#s-8-2)).

**알림 (연동 장애)**

| 조건 | 기준 |
| --- | --- |
| ack 정체 | DELIVERING 시즌의 PENDING이 설정 시간 동안 줄지 않음 |
| DELIVERING 적체 | DELIVERING 시즌 수가 설정 임계치 초과. 짧은 주기 랭킹은 장애 동안 시즌마다 `ranking_entry`, `ranking_submit_key` 파티션이 남아 테이블당 파티션 상한(8192)에 다가간다 |

두 기준은 설정값이다: `DELIVERY_STALL_SEC`(기본 3600초), `DELIVERY_BACKLOG_MAX`(기본 100). 워커 전달 잡이 정체·적체가 시작될 때와 풀릴 때 로그를 한 번씩 남긴다. 정체 기준 시각은 워커가 그 시즌을 처음 본 때 또는 남은 수가 마지막으로 바뀐 때라, 워커가 재시작하면 다시 잰다.

**강제 종료 (GM)**

- 게임 서버가 끝내 가져가지 않는 경우(연동 폐기, 보상 포기 결정)에만 GM이 DELIVERING 시즌을 SETTLED로 넘긴다. 자동으로는 실행하지 않는다.
- `ranking_season.forced_by`(계정 ID), `forced_reason`에 실행자와 사유를 기록한다.
- 남은 PENDING은 상태를 바꾸지 않은 채, 백업 분리 잡의 차례가 오면 백업 테이블로 옮겨진다. 백업 테이블에서 미전달 건을 확인할 수 있다.
- 강제 종료한 시즌의 보상 목록은 빈 목록이다. 포기한 보상이 뒤늦게 발송되지 않게 하기 위해서다. 이미 발송한 건의 늦은 ack는 운영 테이블에 행이 있으면 반영한다. 백업으로 분리된 뒤에는 반영되지 않는다(아래 `notApplied`).

**실패와 재시도**

- 게임 서버는 우편 발송에 성공한 건만 ack한다. ack를 먼저 보내면 발송 실패 시 보상이 유실된다.
- 목록 조회와 ack는 모두 재시도해도 안전하다. 게임 서버는 실패 시 백오프하며 재시도한다.
- ack는 멱등이다. `reward_status = PENDING`인 행만 DELIVERED로 바꾸고(조건부 갱신), 이미 DELIVERED인 행은 성공으로 본다. 반영되지 않은 `member_id`(REJECTED, 보상 없음, 시즌에 없음)는 응답 `notApplied`로 돌려준다. ack 목록은 JSON 배열 하나로 SP에 넘겨 `JSON_TABLE`로 펼친다(정적 SQL).
- 백업으로 분리된 시즌([8.2](#s-8-2))의 ack도 결과 0이지만, 운영 테이블에 행이 없어 보낸 `member_id`가 모두 `notApplied`다. 이미 DELIVERED였던 건도 같다. 게임 서버는 SETTLED 시즌의 `notApplied`를 미지급으로 보지 않고 재시도하지 않는다. 지급 여부는 게임 서버의 지급 멱등 키 기록으로 판단한다.
- ack가 유실되면 해당 행은 다음 조회에 다시 나온다. 게임 서버는 지급 멱등 키 `(ranking_id, season_no, member_id)`로 중복 발송을 거른다.
- 목록은 `member_id` 오름차순 커서로 페이징한다. 한 페이지와 ack 한 번의 최대 건수는 같은 상한(1,000)을 둔다. 대량 처리를 짧은 트랜잭션으로 나누기 위해서다.
- 게임 서버는 전달 대기 시즌 목록(`GET /v1/rewards/pending`: DELIVERING 상태 (ranking_id, season_no)와 남은 건수)을 주기적으로 조회한다. 권장 주기는 1분이다. 호출마다 DELIVERING 시즌별 PENDING 수를 인덱스로 세므로 초 단위 조회는 피한다. 보상은 검수 기간 뒤에 나가므로 1분 늦어도 차이가 없다. 조회 API에는 빈도 제한을 두지 않는다 — 권장 주기를 넘는 호출이 실제로 생기면 그때 둔다.
- 보상을 가져가는 게임 서버 인스턴스가 여럿이면 같은 페이지를 함께 받을 수 있다. 지급 멱등 키 `(ranking_id, season_no, member_id)`로 거른다(ack 유실 때와 같다).

### <a id="s-7-8"></a>7.8 제재 처리

| 적발 시점 | 순위 | reward_status | 표시 |
| --- | --- | --- | --- |
| 시즌 중 | 실시간 순위에서 제거 (`ZREM`) | 정산 시 REJECTED | 노출 안 됨 |
| 검수 중 | 제외 후 재부여 | REJECTED | 순위 없음 |
| 검수 후 (FINALIZING 이후) | 유지 (재부여 안 함) | 그대로 (PENDING도 지급), 회수는 게임 서버 | `sanctioned = 1` |

- 확정이 제외하는 제재는 `review_until` 전에 등록된 것뿐이다. 조기 확정과 보류 해제는 `review_until`을 실제 종료 시각으로 맞춘다 ([D-78](02_DECISIONS.md#d-78)).
- 검수 후 제재의 표시는 DELIVERING 이후면 등록 때, FINALIZING 중이면 DELIVERING 전이 때 붙인다. 분리된 시즌은 Top N에만 붙인다.
- 전 시즌 제재(`season_no = 0`)의 표시는 등록 시점에 FINALIZING·DELIVERING인 시즌에만 붙인다. 이미 SETTLED인 과거 시즌에 표시하려면 그 시즌을 지정해 등록한다.

```sql
CREATE TABLE `ranking_exclusion` (
    `ranking_id`    INT             UNSIGNED               NOT NULL        COMMENT '랭킹 ID (ranking_definition, FK 없음)',
    `season_no`     INT             UNSIGNED               NOT NULL        COMMENT '시즌 번호 (0:해당 랭킹 전 시즌, FK 없음)',
    `member_id`     VARCHAR(64)     COLLATE utf8mb4_bin    NOT NULL        COMMENT '멤버 ID (대소문자 구분)',
    `reason`        VARCHAR(255)                           NOT NULL        COMMENT '제재 사유',
    `created_by`    INT             UNSIGNED               NOT NULL        COMMENT '등록한 관리자 계정 ID (0:SYSTEM, FK 없음)',
    `created_at`    DATETIME(3)                            NOT NULL        COMMENT '등록 시각 (UTC)',
    PRIMARY KEY (`ranking_id`, `season_no`, `member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='제재로 순위에서 제외할 멤버';
```

리컨실러와 재구축은 이 테이블을 확인해 제외 대상을 Redis에 다시 넣지 않는다.

시즌 중 제재는 `ZREM`만으로 끝나지 않는다. 제재된 멤버가 다시 제출하면 API가 Redis에 다시 반영하기 때문이다. 그래서 제재 대상을 Redis 제외 집합에도 두고, 반영 Lua가 확인해 건너뛴다([5.3](#s-5-3)). 원장에는 그대로 기록한다([D-75](02_DECISIONS.md#d-75)).

- **등록:** DB 기록 → `SADD` → `ZREM` 순이다. Redis가 장애면 리컨실러의 1분 동기화가 맞춘다([6.2](#s-6-2)).
- **해제:** DB 삭제 → `SREM` → (OPEN 시즌이면) 원장 값으로 다시 반영한다. 검수가 끝나기 전(REVIEW까지) 시즌의 제재와 전 시즌(`season_no = 0`) 제재만 풀 수 있다. 검수가 끝난 시즌에 이미 붙은 `sanctioned` 표시는 그대로 둔다.

---

## <a id="s-8"></a>8. 아카이브

### <a id="s-8-1"></a>8.1 EXCHANGE 원칙

- `EXCHANGE PARTITION`은 파티션 테이블의 파티션 1개 ↔ 비파티션 일반 테이블 1개 사이에서만 동작한다.
- 교환되는 것은 데이터 파일이며, 대상 테이블은 교환 후에도 일반 테이블이다.
- 목적은 운영 테이블에서 무거운 삭제를 빼내는 것이다. 데이터가 찬 파티션을 직접 DROP하면 운영 테이블에 배타 MDL이 걸린 채로 파일 삭제가 진행된다.
- 운영 테이블에서 일어나는 ADD / EXCHANGE / DROP은 모두 메타데이터 수준이다.

### <a id="s-8-2"></a>8.2 테이블별 생명주기

| 테이블 | 보관 대상 | 분리 시점 | 분리 방식 |
| --- | --- | --- | --- |
| `ranking_entry` | 진행 중 시즌, 확정 결과, 지난 시즌 조회 | 자기 시즌과 다음 시즌 모두 SETTLED (마지막 시즌은 자기 시즌 SETTLED) | EXCHANGE → 백업 |
| `ranking_submit_key` | 진행 + 정산 중 시즌 | SETTLED | EXCHANGE → 백업 |
| `ranking_season_top` | 시즌별 Top N | 분리 없음 (영구) | — |

- 제출 이력(로그 DB `log_ranking_submit`)은 이 표의 대상이 아니다. 로그 DB에서 날짜 기준으로 따로 정리한다 ([4.5](#s-4-5)).
- `ranking_entry`는 자기 시즌이 SETTLED가 아니면 분리하지 않는다. 보상 API는 운영 테이블만 읽으므로, 전달이 끝나지 않은 시즌을 분리하면 남은 PENDING을 조회할 수 없다 ([7.7](#s-7-7)).
- 마지막 시즌은 다음 시즌 행이 없고, 랭킹이 반복 없음(NONE)이거나 종료(ENDED)되었거나 랭킹 `end_at`이 그 시즌 `end_at` 이하인 시즌이다. 다음 시즌이 생기지 않으므로 기다리지 않고 분리한다. 다음 시즌 행이 아직 생성되지 않았을 뿐인 반복 랭킹은 기다린다 ([D-52](02_DECISIONS.md#d-52)).
- SETTLING에서 작업 테이블로 꺼냈다가 되돌리는 것([7.3](#s-7-3))은 분리가 아니다. 파티션은 운영 테이블에 남는다.
- 파티션이 없는 시즌(이미 끝난 채 생성된 빈 시즌, [3.3](#s-3-3))은 분리할 것이 없다. `SP_PARTITION_EXCHANGE`는 교환하지 않고 성공을 돌려준다.
- 분리는 워커의 백업 분리 잡이 1시간마다 `GET_LOCK('podium:archive')`으로 한다. SETTLED 시즌 중 파티션이 남은 시즌(`SP_LIST_ARCHIVE_TARGET`)마다 submit_key → entry 순으로 `SP_PARTITION_EXCHANGE`, `SP_PARTITION_DROP`을 부른다. entry가 1004(다음 시즌 미SETTLED)이면 다음 주기를 기다린다. 성공하면 `job_state`(`job_name = 'archive'`)의 `last_run_at`을 남긴다.

백업 테이블 이름: `{원본}_r{rankingId}_s{seasonNo}`

- 이름에 `ranking_code`를 넣지 않는다. 코드는 대소문자를 구분하는데 테이블 이름은 설치 환경(Windows 기본값 등)에 따라 대소문자를 구분하지 않아 겹칠 수 있고, 운영자 입력 문자열이 DDL 이름에 들어가게 된다 ([D-73](02_DECISIONS.md#d-73)).
- 대신 백업 테이블 COMMENT에 랭킹 코드와 시즌 기간(UTC)을 남긴다(`season backup: ranking 941 (DAILY) season 3, 2026-07-01 00:00 ~ 2026-07-02 00:00 UTC`). 오래된 백업 경고에도 코드와 종료일을 함께 찍는다.

```text
EXCHANGE 절차 (entry, submit_key)
1. CREATE TABLE {원본}_r{id}_s{n} LIKE {원본}
2. ALTER TABLE {원본}_r{id}_s{n} REMOVE PARTITIONING   (빈 테이블, 즉시)
3. ALTER TABLE {원본}_r{id}_s{n} COMMENT = '...'        (랭킹 코드·시즌 기간, 메타데이터만)
4. ALTER TABLE {원본} EXCHANGE PARTITION p_r{id}_s{n} WITH TABLE {원본}_r{id}_s{n}
5. ALTER TABLE {원본} DROP PARTITION p_r{id}_s{n}       (빈 파티션, 즉시)
```

### <a id="s-8-3"></a>8.3 보관 방식

보관본은 파티션 히스토리 테이블이 아닌 **시즌별 일반 테이블**로 둔다.

- 시즌 단위로 독립 삭제, 덤프, 이동이 가능하다.
- 히스토리 스키마 변경이 과거 시즌 전체에 걸리지 않는다.
- 운영 테이블과의 스키마 동기화 부담이 없다.
- 백업 테이블은 자동으로 지우지 않는다. 시즌 길이와 보관 필요는 랭킹마다 다르므로, 시즌 `end_at` + `history_retention`일이 지나면 경고만 하고 덤프·삭제(`DROP TABLE`, 필요하면 별도 스키마로 `RENAME`)는 운영자가 한다.
  - 경고는 상태가 바뀔 때만 남긴다: 기간이 지난 테이블이 생기면 한 번(수와 이름 일부), 모두 정리되면 한 번. `history_retention = 0`은 경고하지 않는다(무기한 보관).
  - 백업 분리 잡이 주기마다 확인한다(`SP_LIST_BACKUP_EXPIRED`). 시즌 행으로 이름을 만들어 맞추므로, 운영자가 이름을 바꿔 둔 테이블은 대상에서 빠진다.
  - 테이블 수는 이 경고로 관리한다. 설치 시 `table_open_cache`, `table_definition_cache`, `open_files_limit`를 예상 보관 수에 맞춰 설정한다.

### <a id="s-8-4"></a>8.4 ranking_season_top

```sql
CREATE TABLE `ranking_season_top` (
    `ranking_id`    INT            UNSIGNED               NOT NULL                 COMMENT '랭킹 ID (ranking_definition, FK 없음)',
    `season_no`     INT            UNSIGNED               NOT NULL                 COMMENT '시즌 번호',
    `final_rank`    INT            UNSIGNED               NOT NULL                 COMMENT '최종 순위',
    `member_id`     VARCHAR(64)    COLLATE utf8mb4_bin    NOT NULL                 COMMENT '멤버 ID (대소문자 구분)',
    `score`         BIGINT         UNSIGNED               NOT NULL                 COMMENT '시즌 최종 스코어',
    `sanctioned`    TINYINT(1)                            NOT NULL    DEFAULT 0    COMMENT '제재 표시 (1:지급 후 제재됨, 0:없음)',
    PRIMARY KEY (`ranking_id`, `season_no`, `final_rank`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='시즌별 상위 순위 영구 보관';
```

- FINALIZING에서 제재 반영 후 상위 `top_size`를 적재한다.
- 검수 후 제재 시 `sanctioned`를 함께 갱신한다 ([D-78](02_DECISIONS.md#d-78)).

### <a id="s-8-5"></a>8.5 조회 데이터 원천

| 조회 | 원천 |
| --- | --- |
| 현재 시즌 순위 | Redis |
| 직전 시즌 전체 순위, 내 순위 | `ranking_entry` (`final_rank`) |
| 모든 시즌 Top N | `ranking_season_top` |
| 그 외 과거 기록 | 백업 테이블 (운영 조회 대상 아님) |

### <a id="s-8-6"></a>8.6 자가 복구 판단

SETTLING이 중간에 끊겨도 다음 호출이 아래 상태를 보고 이어서 진행한다. Redis 자가 복구([6장](#s-6))와는 다른 내용이다.

```text
entry에 시즌 파티션 없음 (빈 시즌, 3.3)                       → SETTLING 완료 (꺼낼 것 없음)
settling 비어 있음, entry 파티션에 final_rank NULL 행 있음 → 꺼내기 (EXCHANGE)
settling에 해당 시즌, final_rank NULL 행 있음              → 가순위 UPDATE 이어서 (MAX(final_rank) 기준, settle_slot·정렬 인덱스 없으면 추가)
settling에 해당 시즌, final_rank NULL 행 없음              → 정렬 인덱스·settle_slot 제거 후 되돌리기 (EXCHANGE)
settling 비어 있음, entry 파티션에 final_rank NULL 행 없음  → SETTLING 완료
settling에 다른 시즌 행                                    → 멈춤, 알림 (1007)
되돌리기 직전 entry 파티션에 행 있음                        → 멈춤, 알림 (1008: 꺼낸 뒤 쓰기 발생)
```

작업 테이블의 `(ranking_id, season_no)` 컬럼으로 어느 시즌 데이터인지 확인한다. 이 판단은 시즌 상태가 SETTLING일 때만 쓴다. FINALIZING 이후에는 제재 제외 행의 `final_rank`가 NULL이라, 가순위가 아직 남은 것으로 잘못 판단하기 때문이다.

---

## 9. Anti-cheat

플레이의 정당성 검증은 게임 서버의 책임이다. 랭킹 서버는 도메인을 몰라도 판단 가능한 이상 징후만 다룬다.

### <a id="s-9-0"></a>9.0 개요

수상한 기록을 자동으로 처벌하지 않는다. 의심 근거를 점수(어뷰징 포인트)로 쌓아 두고, 검수 기간에 GM이 포인트 높은 순으로 보고 판단한다. 오탐이 정상 유저를 해치지 않게 하기 위해서다([D-77](02_DECISIONS.md#d-77)).

| 단계 | 하는 일 | 예 |
| --- | --- | --- |
| 하드 검증 ([9.1](#s-9-1)) | 말이 안 되는 제출은 받지 않는다 | 최대 8,000점인 랭킹에 9,000점, 1분에 너무 잦은 제출 |
| 소프트 탐지 ([9.2](#s-9-2)) | 가능하지만 수상한 기록은 받고, 근거만 남긴다 | 아래 4규칙 |
| 어뷰징 포인트 ([9.3](#s-9-3)) | 걸린 규칙의 가중치 합. 같은 규칙은 시즌당 한 번만 센다 | 속도 30 + 순위 급등 40 = 70 |
| 검수 ([7.5](#s-7-5)) | GM이 보상 대상자를 포인트순으로 보고 제재하거나 둔다 | 제재하면 확정 때 제외·미지급, 두면 그대로 지급 |

| 규칙 | 뜻 | 예 | 적용 |
| --- | --- | --- | --- |
| `VELOCITY` | 1시간 안에 너무 많이 벌었다 | 시간당 1,000점이 보통인데 1시간에 5만 점 | SUM |
| `RANK_JUMP` | 짧은 시간에 순위가 크게 올랐다 | 10분 만에 3,000위 → 5위 | 모두 |
| `BEST_JUMP` | 최고 기록이 갑자기 몇 배가 됐다 | 늘 100점대이던 기록이 600점 | BEST |
| `REJECTED` | 하드 검증에 걸린 적이 있다 | 9,000점 제출이 거부됨 | 모두 |

- "갑자기"를 알려면 이전 값이 필요하다. 리컨실러가 몇 초마다 바뀐 멤버를 훑으면서 Redis에 이전 점수·순위(기준선)를 적어 두고 비교한다([D-83](02_DECISIONS.md#d-83)).
- 기준 값(시간당 몇 점, 몇 위, 몇 배)과 가중치는 랭킹마다 `suspicion_config`로 정한다. 설정이 없으면 탐지하지 않는다.

### <a id="s-9-1"></a>9.1 하드 검증 (적재 시 거부)

| 검증 | 기준 |
| --- | --- |
| 범위 | `score_max` |
| 1회 최대 증분 | `max_delta` (SUM) |
| 제출 빈도 | `max_submit_per_min` (Redis 카운터, 1분 고정 창, 초과 시 2006) |
| 시즌 구간 | `[start_at, end_at)` |

범위와 1회 최대 증분 거부는 사유를 `ranking_submit_key.rejected`와 제출 이력([4.5](#s-4-5))에 기록하고, 강한 의심 신호로 취급한다.

- 제출 빈도 초과는 SP 전에 거부하므로 멱등 키가 없고 제출 이력에만 `RATE_LIMIT`으로 남는다. 같은 `requestId`로 재시도하면 정상 처리된다.
- 시즌 밖 제출도 멱등 키 없이 결과 코드만 돌려준다([4.1](#s-4-1)).
- Redis 장애 시 빈도 검사는 통과시킨다. 원장 적재를 빈도 검사 때문에 막지 않는다.

### <a id="s-9-2"></a>9.2 소프트 탐지 (받되 표시)

- **속도:** 시간당 획득량이 임계치를 초과
- **순위 급등:** 짧은 시간에 큰 폭으로 순위 상승
- **BEST 급등:** 새 기록이 이전 최고의 N배 이상
- **하드 검증 거부:** [9.1](#s-9-1)의 거부도 근거로 쌓는다

오탐이 정상 유저를 해치지 않도록 거부하지 않는다. 방식은 [D-83](02_DECISIONS.md#d-83)이다.

| 규칙 | 어디서 | 비교 대상 |
| --- | --- | --- |
| `VELOCITY` (SUM) | 리컨실러 L2 스캔 | 점수 기준선 `:sb` (1시간 창). 없으면 첫 행만 0점 기준 |
| `RANK_JUMP` | 리컨실러 L2 스캔 | 순위 기준선 `:rb` (`withinMinutes` 창). 없으면 기준선만 세움 |
| `BEST_JUMP` (BEST) | 리컨실러 L2 스캔 | 마지막으로 본 기록 `:sb` |
| `REJECTED` | `SP_SUBMIT_SCORE` 거부 커밋 뒤 | — (거부 사유·requestId를 근거로) |

- 기준선은 Redis에만 둔다. 유실되면 한 창 동안 탐지하지 못한다.
- 창은 고정 창의 근사라, 창 경계에 걸친 증가는 놓칠 수 있다.

### <a id="s-9-3"></a>9.3 어뷰징 포인트

```sql
CREATE TABLE `ranking_suspicion` (
    `suspicion_id`    BIGINT         UNSIGNED               NOT NULL    AUTO_INCREMENT    COMMENT '어뷰징 근거 ID',
    `ranking_id`      INT            UNSIGNED               NOT NULL                      COMMENT '랭킹 ID (ranking_definition, FK 없음)',
    `season_no`       INT            UNSIGNED               NOT NULL                      COMMENT '시즌 번호',
    `member_id`       VARCHAR(64)    COLLATE utf8mb4_bin    NOT NULL                      COMMENT '멤버 ID (대소문자 구분)',
    `rule_code`       VARCHAR(32)    COLLATE utf8mb4_bin    NOT NULL                      COMMENT '탐지 규칙 코드 (suspicion_config의 키, 대소문자 구분)',
    `weight`          INT            UNSIGNED               NOT NULL                      COMMENT '가중치 (탐지 시점의 suspicion_config 값)',
    `evidence`        JSON                                  NOT NULL                      COMMENT '탐지 근거 (규칙별 수치)',
    `created_at`      DATETIME(3)                           NOT NULL                      COMMENT '탐지 시각 (UTC)',
    PRIMARY KEY (`suspicion_id`),
    KEY `ix_member_id` (`ranking_id`, `season_no`, `member_id`),
    UNIQUE KEY `ux_rule` (`ranking_id`, `season_no`, `member_id`, `rule_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='어뷰징 포인트 근거';
```

`suspicion_config` 형식 ([D-76](02_DECISIONS.md#d-76)):

```json
{
  "rules": {
    "VELOCITY":  { "weight": 30, "maxPerHour": 50000 },
    "RANK_JUMP": { "weight": 40, "ranks": 1000, "withinMinutes": 10 },
    "BEST_JUMP": { "weight": 30, "ratio": 5 },
    "REJECTED":  { "weight": 10 }
  }
}
```

- **규칙:** `VELOCITY`는 SUM, `BEST_JUMP`는 BEST에만 적용한다. `REJECTED`는 하드 검증 거부([9.1](#s-9-1))다.
- **꺼짐:** 설정이 NULL이면 탐지하지 않는다. `rules`에 없는 규칙은 꺼진 것이다.
- **적재:** 같은 규칙은 시즌·멤버마다 한 번만 적재한다(`(ranking_id, season_no, member_id, rule_code)` UNIQUE, `INSERT IGNORE`). 포인트 상한은 켜진 규칙 가중치의 합이다.
- **형식 검증:** 관리 API의 랭킹 등록·수정에서 한다.

- 포인트는 근거 행의 가중치 합으로 계산한다. 가중치는 `suspicion_config`에 둔다.
- 포인트는 판정이 아니라 지표다. 자동 조치는 하지 않고, 검수 목록의 정렬에만 쓴다 ([D-77](02_DECISIONS.md#d-77)).
- 시즌 단위로 누적한다. 검수 화면에 이전 시즌 포인트를 참고로 표시하되 합산하지 않는다.

---

## 10. 외부 API

### <a id="s-10-1"></a>10.1 인증

- `x-api-key` 헤더. 서버 간 호출 전용이며 클라이언트에 배포하지 않는다.
- TLS 필수. 가능하면 IP 허용 목록.
- 권한 분리: `write`(제출), `read`(조회), `reward`(보상 수신). 관리 API는 별도 프로세스에서 GM 계정·세션 쿠키로 인증한다([10.4](#s-10-4)).
- 복수 키 동시 활성 (무중단 교체). DB에는 해시만 저장한다.
- 키는 32바이트 난수(base64url 43자)이며 발급 시 한 번만 보여준다. 저장은 SHA-256 해시다. 엔트로피가 충분한 난수라 느린 해시(bcrypt 등)가 필요 없고, 요청마다 드는 비용을 피한다.
- API는 기동 시 활성 키 목록을 메모리에 올리고 30초마다 다시 읽는다. 요청마다 DB를 조회하지 않는다. 기동 시 읽기에 실패하면 기동을 거부하고, 재조회 실패 시 기존 목록을 유지하고 경고한다. 이전 재조회가 끝나지 않았으면(DB 정지 등) 이번 차례는 건너뛴다. 겹쳐 쌓이면 호출 제한 시간(`DB_QUERY_TIMEOUT_MS`)까지 풀 커넥션을 잡기 때문이다. 랭킹 정의 캐시([D-56](02_DECISIONS.md#d-56))도 같다.
- 새 키는 발급 후 30초가 지나야 모든 인스턴스에서 통과한다. 교체는 발급 → 30초 대기 → 게임 서버 설정 변경 → 옛 키 폐기 순으로 한다.
- 유출 대응처럼 폐기를 즉시 반영해야 하면 폐기 후 API를 재시작한다. 재조회가 연속으로 실패하면(DB 장애 등) 폐기가 반영되지 않으므로 알린다.
- 발급과 폐기는 CLI(`npm run credential`)로 한다. 관리 API에는 API 키 엔드포인트를 두지 않는다([10.4](#s-10-4)).
- 로그에는 키 대신 `api_credential_id`를 남긴다.

```sql
CREATE TABLE `api_credential` (
    `api_credential_id`    INT            UNSIGNED    NOT NULL    AUTO_INCREMENT    COMMENT 'API 키 ID',
    `key_name`             VARCHAR(64)                NOT NULL                      COMMENT '키 이름 (용도 식별, 예: game-server-live)',
    `key_hash`             BINARY(32)                 NOT NULL                      COMMENT '키 SHA-256 해시',
    `scopes`               TINYINT        UNSIGNED    NOT NULL                      COMMENT '권한 비트 (1:WRITE 제출, 2:READ 조회, 4:REWARD 보상 수신) [codes.ApiScope]',
    `created_at`           DATETIME(3)                NOT NULL                      COMMENT '발급 시각 (UTC)',
    `revoked_at`           DATETIME(3)                            DEFAULT NULL      COMMENT '폐기 시각 (UTC, NULL:활성)',
    PRIMARY KEY (`api_credential_id`),
    UNIQUE KEY `ux_key_hash` (`key_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='서버 간 호출 API 키';
```

### <a id="s-10-2"></a>10.2 엔드포인트

| 메서드 | 경로 | 권한 | 설명 | 구현 |
| --- | --- | --- | --- | --- |
| POST | `/v1/rankings/{id}/scores` | write | 스코어 제출 (`memberId`, `value`, `seasonNo`, `requestId`, `meta?`. `sourceSeq`는 LATEST 전용으로 2차 범위) | ✅ |
| GET | `/v1/rankings/{id}/top?offset&size&memberId` | read | 현재 시즌 상위 페이징 (`size` 기본 20·최대 100, `memberId`를 주면 내 순위 함께) | ✅ |
| GET | `/v1/rankings/{id}/members/{memberId}` | read | 현재 시즌 내 순위 | ✅ |
| GET | `/v1/rankings/{id}/seasons/current` | read | 현재 시즌 정보 | ✅ |
| GET | `/v1/rankings/{id}/seasons/{n}/results?offset&size` | read | 직전 시즌 결과 | ✅ |
| GET | `/v1/rankings/{id}/seasons/{n}/results/{memberId}` | read | 직전 시즌 내 결과 | ✅ |
| GET | `/v1/rankings/{id}/seasons/{n}/top?offset&size` | read | 시즌별 Top N (`top_size`까지 영구) | ✅ |
| GET | `/v1/rankings/{id}/seasons/{n}/rewards?cursor&size` | reward | 전달 대상 목록 (`size` 기본·최대 1000) | ✅ |
| POST | `/v1/rankings/{id}/seasons/{n}/rewards/ack` | reward | 전달 완료 (멱등, [7.7](#s-7-7)) | ✅ |
| GET | `/v1/rewards/pending` | reward | 전달 대기 시즌 목록과 남은 건수 (DELIVERING 시즌을 찾는 주기 확인) | ✅ |

`sanctioned` 행은 플래그와 함께 반환한다. 표시 방식은 게임 서버가 정한다.

게임 서버는 `seasons/current`로 시즌 번호, 시작·종료 시각을 조회해 캐시하고 클라이언트 표시와 제출(`seasonNo`)에 사용한다. 시즌 경계(`end_at`)가 지나면 다시 조회한다. 종료 시각은 운영 중에 앞당겨질 수 있으므로(조기 종료, [2.8](#s-2-8)) 주기적으로(예: 1분) 다시 조회하고, 제출이 1103(현재 시즌 아님)으로 거부되면 바로 다시 조회한다.

### <a id="s-10-3"></a>10.3 응답과 결과 코드

- 성공은 HTTP 200과 `{ result: 0, data }`, 실패는 `{ result, message }`다. 비즈니스 실패를 200으로 보내지 않는다.
- SP 코드와 API 코드는 번호가 서로 겹치지 않는다([D-55](02_DECISIONS.md#d-55)). SP의 RESULT를 변환 없이 응답 `result`와 `log_ranking_submit.result_code`로 내보내, 대역만 보고 발생 위치를 안다. 이미 쓴 번호의 의미는 바꾸지 않는다.

| 대역 | 발생 위치 | HTTP |
| --- | --- | --- |
| 10xx | SP: 관리·공통 | 400 등 |
| 11xx | SP: 제출 | 400·404·409 등 (코드별) |
| 12xx | SP: API 키 | (CLI 전용) |
| 13xx | SP: 조회 (1301 현재 시즌 없음) | 404 |
| 14xx | SP: 관리 계정 (로그인·잠금·역할 재확인 등, [10.4](#s-10-4)) | 400·401·403·404·409·423 (코드별) |
| 15xx | SP: 관리 랭킹 (없음·코드 중복·수정 불가, [2.8](#s-2-8)) | 404·409 |
| 16xx | SP: 제재 (중복·시즌 없음·해제 불가·제재 없음, [7.8](#s-7-8)) | 404·409 |
| 17xx | SP: 검수·전달 조작 (검수 중 아님·보류 중·전달 중 아님, [7.5](#s-7-5), [7.7](#s-7-7)) | 409 |
| 20xx | API 계층: 2001 요청 형식 400(바디는 타입 변환 없음 — `"10"`은 정수가 아니다. 쿼리·경로는 숫자 문자열을 변환), 2002 인증 401, 2003 권한 403, 2004 경로 없음 404, 2005 시간 초과 503, 2006 제출 빈도 초과 429, 2007 순위 집계 중 503, 2008\~2013 관리 API([10.4](#s-10-4)의 표) | 코드별 |
| 5000 | 앱 미분류 예외 | 500 |
| 50001 | DB 시스템 오류 (SP EXIT HANDLER, 연결 거부·끊김·무응답·풀 대기열 초과 등 SP 호출 자체의 실패) | 500 |

- 대역 하나에 코드는 99개까지다. 넘치면 예비 대역을 쓴다.
- 코드별 메시지와 HTTP 상태는 `src/core/errors.ts`의 `ERROR_MAP`에서만 관리하고, Swagger 문서의 결과 코드 표도 여기서 만든다.
- 응답 헤더 `x-request-id`는 그 요청의 로그 두 줄(요청/응답)을 짝짓는 ID다. 문의 시 이 값을 받는다.
- 처리 제한 시간(`API_TIMEOUT_MS`, 기본 5초)을 넘으면 2005를 응답하지만 진행 중인 SP는 취소되지 않아 반영될 수 있다. 제출은 같은 `requestId`로 재시도한다.
- DB가 응답하지 않을 때 요청이 끝없이 쌓이지 않게 한다 ([D-71](02_DECISIONS.md#d-71)). 풀 대기열은 커넥션 수 × 20까지이고, 넘으면 기다리지 않고 50001이다. API의 DB 호출은 `DB_QUERY_TIMEOUT_MS`(기본 20초)를 넘으면 커넥션을 버리고 50001이다. 버린 커넥션의 SP도 취소되지 않으므로, 2005와 마찬가지로 같은 `requestId`로 재시도해 맞춘다.
- Swagger UI(`/docs`)는 `API_DOCS=1`일 때만 연다.

### <a id="s-10-4"></a>10.4 관리 API

운영 도구의 HTTP API다([D-74](02_DECISIONS.md#d-74)). 7단계 운영 웹이 이 API를 쓰고, 관리 API가 운영 웹 파일도 같은 출처로 제공한다([D-85](02_DECISIONS.md#d-85)).

**프로세스와 설정**

- `npm run start:admin`(`dist/admin.js`)으로 S2S API와 따로 띄운다. 경로 접두어는 `/admin/v1`이다.
- 조회도 메인 DB(마스터)에서 한다. 관리 트래픽은 적고, 목록은 작은 페이지로 나눠 읽는다.
- TLS는 앞단(리버스 프록시)이 맡는다. 쿠키에 `Secure`를 붙이므로 HTTPS가 아니면 브라우저가 쿠키를 보내지 않는다(`localhost`는 예외).
- 운영 웹 응답(정적 파일, `index.html`)에는 CSP·`X-Frame-Options: DENY`·`X-Content-Type-Options: nosniff`를 붙인다([D-85](02_DECISIONS.md#d-85)). API 응답(JSON)에는 붙이지 않는다.

| 환경 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `ADMIN_PORT` | 3200 | 수신 포트 |
| `ADMIN_HOST` | `::` | 수신 주소. 기본은 IPv6+IPv4이고, IPv6가 꺼진 호스트만 `0.0.0.0` |
| `ADMIN_ORIGINS` | (없음) | 허용 Origin 목록, 쉼표 구분 (예: `https://gm.example.com`) |
| `ADMIN_SESSION_IDLE_MIN` | 30 | 요청이 없으면 세션이 끝나는 시간(분) |
| `ADMIN_SESSION_MAX_HOURS` | 12 | 로그인 후 세션 최대 수명(시간) |
| `ADMIN_TRUST_PROXY` | 0 | 1이면 앞단 프록시의 `X-Forwarded-For`로 요청 IP를 정한다(감사 로그). 프록시 뒤에서만 켠다 |

**계정과 역할**

- 역할은 1:viewer(조회), 2:operator(GM 조작), 3:admin(operator 권한과 계정 관리)이다. 숫자가 클수록 권한이 크다. 알 수 없는 값은 viewer로 본다.
- 계정 상태는 1:활성, 2:사용중지다. 계정을 지우지 않는다. 감사 로그의 `admin_account_id`를 추적하기 위해서다.
- 자기 계정의 역할 변경과 사용중지는 거부한다(1406). admin이 한 명도 남지 않는 실수를 막는다.
- 첫 admin은 CLI로 만든다: `node dist/adminctl.js create --login-id <id> --name <이름>`. 초기 비밀번호는 CLI가 난수로 만들어 stdout에 한 번만 출력한다. 모든 admin이 비밀번호를 잃으면 같은 CLI의 `reset-password --login-id <id>`로 초기화한다. CLI 조작은 감사 로그에 SYSTEM(0)으로 남는다.
- SP의 역할 재확인(`FN_GET_ADMIN_ROLE`)은 요청자 0을 SYSTEM(ADMIN)으로 본다. 세션의 계정 ID는 1부터라 관리 API 경로는 0을 넘길 수 없다.

**비밀번호**

- 12\~128자이며, 문자 조합 규칙은 두지 않는다. 아이디와 같으면 거부한다(2008). 상한은 아주 긴 입력으로 해시 비용을 키우는 공격을 막는다.
- 해시는 `crypto.scrypt`(N=2^14, r=8, p=5, 솔트 16바이트, 출력 32바이트, OWASP 권장 조합 중 메모리 16MB)다. 저장 형식은 `scrypt$N$r$p$솔트$해시`(base64url)다. 파라미터를 함께 저장해, 나중에 올려도 기존 해시를 검증할 수 있다.
- 초기 비밀번호(생성, 초기화)는 `must_change_password = 1`이다. 바꾸기 전에는 `me`, 비밀번호 변경, 로그아웃만 된다(1403).
- 비밀번호를 바꾸거나 초기화하면 그 계정의 세션을 모두 지운다. 본인이 바꾼 경우에는 새 세션을 하나 발급해, 그 화면에서 계속 쓸 수 있게 한다.

**로그인과 세션**

```text
1. SP가 login_id로 계정(해시, 상태, 잠금)을 반환 (없으면 빈 결과)
2. 앱이 scrypt로 비교 (계정이 없어도 더미 해시로 비교해 응답 시간을 맞춘다)
3. 실패: SP가 fail_count를 올린다 → 1401. 5회째는 locked_until = 지금 + 15분 → 1402
   성공: SP가 잠금·상태를 다시 확인하고, fail_count를 0으로, 세션 행을 추가 → 쿠키
```

- 응답은 "아이디 또는 비밀번호가 틀림"(1401) 하나다. 아이디 존재 여부를 알려 주지 않는다. 잠긴 계정은 비밀번호가 맞아도 1402다.
- 비밀번호 변경도 잠긴 동안은 현재 비밀번호를 비교하지 않고 1402다(앱과 SP 모두 확인). 현재 비밀번호가 틀리면 로그인 실패 횟수에 들어간다. 잠긴 동안 비교를 허용하면 세션을 가진 사람이 제한 없이 대입할 수 있다.
- 쿠키는 `__Host-podium_admin`, `HttpOnly; Secure; SameSite=Strict; Path=/`이다. `__Host-` 접두어가 있으면 브라우저가 Domain 지정과 Secure 누락을 거부한다.
- 토큰은 32바이트 난수(base64url)이며 DB에는 SHA-256 해시만 둔다.
- 요청마다 SP가 해시로 세션을 찾는다. 다음 중 하나면 세션을 지우고 2002를 응답한다.
  - `last_seen_at`이 유휴 시간을 넘김
  - `expires_at`이 지남
  - 계정이 사용중지됨
- `last_seen_at`은 1분이 지났을 때만 갱신해, 요청마다 쓰지 않는다. 그래서 유휴 만료는 최대 1분 늦다.
- 역할은 세션에 복사하지 않고 매번 계정 행에서 읽는다. 역할 변경이 다음 요청부터 바로 적용된다.
- 로그인할 때 그 계정의 만료된 세션을 지운다. 정리 잡은 두지 않는다. 다시 로그인하지 않는 계정의 만료 행만 남는다. 그 계정이 마지막에 가지고 있던 세션 수만큼이라 크게 늘지 않는다.

**CSRF**

- 쿠키가 `SameSite=Strict`라 다른 사이트에서 보낸 요청에는 쿠키가 붙지 않는다.
- 상태를 바꾸는 요청(POST, PATCH, DELETE)에 `Origin` 헤더가 있으면 `ADMIN_ORIGINS`에 있어야 하고, 목록에 없으면 2003이다. `Origin`이 없는 요청(curl, 테스트)은 통과한다. 브라우저는 상태를 바꾸는 요청에 항상 `Origin`을 붙이므로 브라우저 요청은 이 검사를 피할 수 없다.

**권한 확인**

- 앱이 경로별 최소 역할을 확인한다(2003).
- 계정 관리 SP(생성·수정·초기화·잠금 해제)와 이후의 GM 조작 SP는 `i_requester_id`를 받아 `FN_GET_ADMIN_ROLE`로 다시 확인한다(1405). 사용중지된 계정은 이 함수가 0을 돌려줘 모두 거부된다. 로그인·세션 SP는 역할 대신, 계정 행을 잠근 뒤 상태와 로그인 잠금 여부를 다시 본다.

**감사 로그**

- 로그인(성공·실패), 로그아웃, 비밀번호 변경, 계정 조작, 이후의 GM 조작은 모두 로그 DB `log_admin_audit`에 남긴다.
- 메인 SP가 커밋된 뒤 따로 적는다. 감사 로그 적재에 실패해도 조작은 되돌리지 않고 앱 로그에 오류로 남긴다(개발 컨벤션 7장).
- 변경 전·후는 JSON이다. 비밀 필드(`password`, `currentPassword`, `newPassword`, `initialPassword`, `password_hash`)는 `***`다. 요청 로그 마스킹 목록에도 같은 키와 `cookie`, `set-cookie`를 넣는다.
- 적재 SP만 있고 고치거나 지우는 SP는 없다. 앱 계정은 EXECUTE 권한만 있어 테이블을 직접 바꿀 수 없다. 건수가 적어 파티션과 자동 삭제를 두지 않는다.

**엔드포인트**

| 메서드 | 경로 | 역할 | 설명 |
| --- | --- | --- | --- |
| POST | `/admin/v1/auth/login` | (없음) | 로그인 (`loginId`, `password`) → 쿠키, 계정 정보 |
| POST | `/admin/v1/auth/logout` | 로그인 | 현재 세션 삭제 |
| GET | `/admin/v1/auth/me` | 로그인 | 내 계정 (역할, `mustChangePassword`) |
| POST | `/admin/v1/auth/password` | 로그인 | 비밀번호 변경 (`currentPassword`, `newPassword`) |
| GET | `/admin/v1/accounts?offset&size` | admin | 계정 목록 |
| POST | `/admin/v1/accounts` | admin | 계정 생성 (`loginId`, `name`, `role`) → 초기 비밀번호 한 번 반환 |
| PATCH | `/admin/v1/accounts/{id}` | admin | 이름, 역할, 상태 변경 |
| POST | `/admin/v1/accounts/{id}/password-reset` | admin | 초기화 → 새 초기 비밀번호 한 번 반환, 세션 모두 삭제 |
| POST | `/admin/v1/accounts/{id}/unlock` | admin | 잠금 해제 |
| GET | `/admin/v1/audit?offset&size&accountId&action` | admin | 감사 로그 조회 (최신순) |

- 초기 비밀번호는 admin이 정하지 않고 서버가 난수(16자)로 만든다. 응답에 한 번만 담고, 응답 로그에서는 가린다.
- API 키 발급·폐기는 CLI(`npm run credential`)를 그대로 쓴다.

**랭킹 등록·수정** ([2.7](#s-2-7), [2.8](#s-2-8), [D-81](02_DECISIONS.md#d-81))

| 메서드 | 경로 | 역할 | 설명 |
| --- | --- | --- | --- |
| GET | `/admin/v1/rankings?name&status&offset&size` | viewer | 랭킹 목록 (ID순, 이름 부분 일치·상태로 거르기) |
| GET | `/admin/v1/rankings/{id}` | viewer | 정의, 보상 구간, 끝나지 않은 시즌 |
| GET | `/admin/v1/rankings/{id}/seasons?offset&size` | viewer | 시즌 이력 (모든 상태, 최신 시즌부터, 확정 참가자 수·완료 시각·강제 종료 계정과 사유) |
| POST | `/admin/v1/rankings` | operator | 등록 (정의 + 보상 구간) → `rankingId` |
| PATCH | `/admin/v1/rankings/{id}` | operator | 수정. 보낸 필드만 바뀐다. 불변 필드를 보내면 2001 |
| PUT | `/admin/v1/rankings/{id}/tiers` | operator | 보상 구간 전체 교체 |

- `ranking_id`는 DB가 정한다(AUTO_INCREMENT). 게임 서버는 등록 응답의 ID를 설정에 넣는다.
- `ranking_code`는 영문·숫자·`.`·`_`·`-` 1\~64자이며 대소문자를 구분한다.
- 등록·구간 교체는 정의 → 보상 구간 순으로 한 트랜잭션이다. PATCH의 시즌 변경은 정의 → 시즌 순이다(`database/TABLE_LOCK_ORDER.md`의 잠금 순서).
- 감사 로그 `action`은 `ranking.create`, `ranking.update`, `ranking.tiers`이고 변경 전·후를 남긴다.

**제재** ([7.8](#s-7-8), [D-75](02_DECISIONS.md#d-75), [D-78](02_DECISIONS.md#d-78))

| 메서드 | 경로 | 역할 | 설명 |
| --- | --- | --- | --- |
| GET | `/admin/v1/rankings/{id}/exclusions?seasonNo&memberId&offset&size` | viewer | 제재 목록 (최신 등록순) |
| POST | `/admin/v1/rankings/{id}/exclusions` | operator | 등록 (`seasonNo`, `memberId`, `reason`). `seasonNo = 0`이면 전 시즌 |
| DELETE | `/admin/v1/rankings/{id}/exclusions/{seasonNo}/{memberId}` | operator | 해제 |

- `memberId`는 제출 API와 같은 규칙이다. `reason`은 1\~255자다.
- 지정한 시즌이 없으면 거부한다(1602). 아직 만들어지지 않은 미래 시즌에는 시즌 번호로 걸 수 없으므로 전 시즌(0)으로 건다.
- 목록의 `createdBy`는 계정 ID, `createdByName`은 그 계정의 지금 이름이다(0은 `SYSTEM`). 등록 당시 이름은 감사 로그에 있다.
- 등록 SP는 시즌 행 공유 잠금 → `ranking_exclusion` 추가 → (DELIVERING 이후면) `sanctioned` 표시 순서로 한 트랜잭션에서 처리한다. 분리된 시즌은 `ranking_season_top`에만 표시한다.
- SP가 커밋된 뒤 앱이 `SADD` → `ZREM`을 하고, 해제 때는 `SREM` → (OPEN 시즌이면) 원장 값 재반영을 한다. Redis가 실패해도 응답은 성공이고 `redisSynced: false`를 담는다. 리컨실러가 1분 안에 맞춘다.
- 해제는 REVIEW까지인 시즌의 제재와 전 시즌 제재만 된다(1603). 이미 붙은 `sanctioned` 표시는 지우지 않는다.
- 감사 로그 `action`은 `exclusion.create`, `exclusion.delete`이고 등록·삭제된 행을 남긴다.

**검수·전달 조작** ([7.5](#s-7-5), [7.7](#s-7-7), [D-82](02_DECISIONS.md#d-82))

| 메서드 | 경로 | 역할 | 설명 |
| --- | --- | --- | --- |
| GET | `/admin/v1/seasons/actionable?offset&size` | viewer | 작업 대기 시즌 (REVIEW·DELIVERING, 전 랭킹) |
| GET | `/admin/v1/rankings/{id}/seasons/{n}/review?offset&size` | viewer | 검수 목록, 가순위 참가자 수(`participants`), 예상 보상 공백(`rewardGaps`, [2.6](#s-2-6)) |
| POST | `/admin/v1/rankings/{id}/seasons/{n}/review/hold` | operator | 검수 보류 |
| DELETE | `/admin/v1/rankings/{id}/seasons/{n}/review/hold` | operator | 보류 해제 |
| POST | `/admin/v1/rankings/{id}/seasons/{n}/review/finalize` | operator | 조기 확정 |
| POST | `/admin/v1/rankings/{id}/seasons/{n}/force-settle` | operator | 강제 종료 (`reason` 1\~255자) |

- 네 조작은 재시도해도 안전하다. 이미 보류·해제·확정 진행·강제 종료된 상태면 성공을 돌려주고 값을 바꾸지 않는다.
- 감사 로그 `action`은 `review.hold`, `review.release`, `review.finalize`, `season.force_settle`이다. 강제 종료는 사유와 남은 PENDING 수를 남긴다.

**결과 코드 (17xx: SP 검수·전달 조작)**

| 코드 | 의미 | HTTP |
| --- | --- | --- |
| 1701 | 검수 중인 시즌이 아님 | 409 |
| 1702 | 보류 중이라 조기 확정할 수 없음 | 409 |
| 1703 | 전달 중인 시즌이 아님 | 409 |

랭킹이나 시즌이 없으면 1002다.

**결과 코드 (16xx: SP 제재)**

| 코드 | 의미 | HTTP |
| --- | --- | --- |
| 1601 | 이미 같은 제재가 있음 | 409 |
| 1602 | 시즌 없음 | 404 |
| 1603 | 검수가 끝난 시즌이라 해제할 수 없음 | 409 |
| 1604 | 해제할 제재 없음 | 404 |

랭킹이 없으면 1501이다.

**결과 코드 (14xx: SP 관리 계정)**

| 코드 | 의미 | HTTP |
| --- | --- | --- |
| 1401 | 아이디 또는 비밀번호가 틀림 | 401 |
| 1402 | 계정이 잠김 (15분) | 423 |
| 1403 | 비밀번호를 먼저 바꿔야 함 | 403 |
| 1404 | 계정 없음 | 404 |
| 1405 | 권한 부족 (SP 재확인) | 403 |
| 1406 | 자기 계정의 역할·상태는 바꿀 수 없음 | 400 |
| 1407 | `login_id` 중복 | 409 |
| 2008 | 비밀번호 규칙 위반 (API 계층) | 400 |

**결과 코드 (15xx: SP 관리 랭킹, 2009\~2013: API 계층)**

| 코드 | 의미 | HTTP |
| --- | --- | --- |
| 1501 | 랭킹 없음 | 404 |
| 1502 | `ranking_code` 중복 | 409 |
| 1503 | 지금 상태에서 바꿀 수 없음 (시즌 시작 뒤 일정 변경, ENDED 뒤 상태·일정·종료 변경, 지난 시각으로 줄이기, 끝난 랭킹 늘리기) | 409 |
| 2009 | 비트 예산 초과 ([2.4](#s-2-4)) | 400 |
| 2010 | 시즌 일정 규칙 위반 (시작 시각, 시간대, MONTHLY 시작일, FIXED 길이) | 400 |
| 2011 | 정산 시작 지연 + 검수 기간이 시즌 길이 이상 | 400 |
| 2012 | 보상 구간 규칙 위반 | 400 |
| 2013 | 시즌 스케줄러와 겹침. 잠시 후 다시 시도 | 503 |

```sql
CREATE TABLE `admin_account` (
    `admin_account_id`        INT            UNSIGNED    NOT NULL    AUTO_INCREMENT    COMMENT 'GM 계정 ID',
    `login_id`                VARCHAR(64)                NOT NULL                      COMMENT '로그인 아이디',
    `display_name`            VARCHAR(64)                NOT NULL                      COMMENT '표시 이름 (감사 로그 스냅샷)',
    `role`                    TINYINT        UNSIGNED    NOT NULL                      COMMENT '역할 (1:VIEWER 조회, 2:OPERATOR GM 조작, 3:ADMIN 계정 관리 포함) [codes.AdminRole]',
    `status`                  TINYINT        UNSIGNED    NOT NULL                      COMMENT '상태 (1:ACTIVE 활성, 2:DISABLED 사용중지) [codes.AdminStatus]',
    `password_hash`           VARCHAR(160)               NOT NULL                      COMMENT '비밀번호 해시 (scrypt$N$r$p$솔트$해시)',
    `must_change_password`    TINYINT        UNSIGNED    NOT NULL                      COMMENT '비밀번호 변경 필요 (1:초기 비밀번호)',
    `fail_count`              TINYINT        UNSIGNED    NOT NULL                      COMMENT '연속 로그인 실패 횟수',
    `locked_until`            DATETIME(3)                            DEFAULT NULL      COMMENT '잠금 해제 시각 (UTC, NULL:잠금 없음)',
    `password_changed_at`     DATETIME(3)                NOT NULL                      COMMENT '비밀번호 설정 시각 (UTC)',
    `created_at`              DATETIME(3)                NOT NULL                      COMMENT '생성 시각 (UTC)',
    `created_by`              INT            UNSIGNED    NOT NULL                      COMMENT '생성자 계정 ID (0:SYSTEM CLI)',
    `updated_at`              DATETIME(3)                NOT NULL                      COMMENT '최종 수정 시각 (UTC)',
    `updated_by`              INT            UNSIGNED                DEFAULT NULL      COMMENT '최종 수정자 계정 ID',
    PRIMARY KEY (`admin_account_id`),
    UNIQUE KEY `ux_login_id` (`login_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='GM 계정';

CREATE TABLE `admin_session` (
    `admin_session_id`    BIGINT         UNSIGNED    NOT NULL    AUTO_INCREMENT    COMMENT '세션 ID',
    `admin_account_id`    INT            UNSIGNED    NOT NULL                      COMMENT 'GM 계정 ID (admin_account, FK 없음)',
    `token_hash`          BINARY(32)                 NOT NULL                      COMMENT '세션 토큰 SHA-256 해시',
    `created_at`          DATETIME(3)                NOT NULL                      COMMENT '로그인 시각 (UTC)',
    `last_seen_at`        DATETIME(3)                NOT NULL                      COMMENT '마지막 요청 시각 (UTC, 1분 단위 갱신)',
    `expires_at`          DATETIME(3)                NOT NULL                      COMMENT '최대 수명 만료 시각 (UTC)',
    `client_ip`           VARCHAR(45)                NOT NULL                      COMMENT '로그인 IP',
    PRIMARY KEY (`admin_session_id`),
    UNIQUE KEY `ux_token_hash` (`token_hash`),
    KEY `ix_admin_account_id` (`admin_account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='GM 로그인 세션';

-- 로그 DB
CREATE TABLE `log_admin_audit` (
    `log_admin_audit_id`    BIGINT         UNSIGNED    NOT NULL    AUTO_INCREMENT    COMMENT '감사 로그 ID',
    `admin_account_id`      INT            UNSIGNED    NOT NULL                      COMMENT '실행자 계정 ID (0:SYSTEM CLI, 로그인 실패는 대상 계정 또는 0)',
    `login_id`              VARCHAR(64)                NOT NULL                      COMMENT '실행자 아이디 스냅샷 (로그인 실패는 입력값)',
    `role`                  TINYINT        UNSIGNED    NOT NULL                      COMMENT '실행 시 역할 스냅샷 (0:미인증) [codes.AdminRole]',
    `action`                VARCHAR(64)                NOT NULL                      COMMENT '조작 (예: auth.login, account.create)',
    `target_type`           VARCHAR(32)                            DEFAULT NULL      COMMENT '대상 종류 (account, ranking, season 등)',
    `target_id`             VARCHAR(64)                            DEFAULT NULL      COMMENT '대상 ID',
    `result_code`           INT            UNSIGNED    NOT NULL                      COMMENT '결과 코드 (0:성공)',
    `before_json`           JSON                                   DEFAULT NULL      COMMENT '변경 전 (비밀 필드 가림)',
    `after_json`            JSON                                   DEFAULT NULL      COMMENT '변경 후 (비밀 필드 가림)',
    `request_id`            VARCHAR(36)                NOT NULL                      COMMENT '요청 ID (x-request-id, CLI는 실행마다 새로)',
    `client_ip`             VARCHAR(45)                NOT NULL                      COMMENT '요청 IP (CLI는 빈 문자열)',
    `created_at`            DATETIME(3)                NOT NULL                      COMMENT '기록 시각 (UTC)',
    PRIMARY KEY (`log_admin_audit_id`),
    KEY `ix_created_at` (`created_at`),
    KEY `ix_admin_account_id_created_at` (`admin_account_id`, `created_at`),
    KEY `ix_target` (`target_type`, `target_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='GM 조작 감사 로그 (추가 전용)';
```

---

## 11. 운영 원칙

### <a id="s-11-1"></a>11.1 MDL 대응

`ranking_entry`는 여러 랭킹이 공유하므로, DDL이 배타 MDL 대기 중이면 뒤의 모든 랭킹 쓰기가 막힌다.

- DDL 세션은 `lock_wait_timeout`을 짧게(예: 2초) 설정하고, 실패 시 재시도한다.
- 운영 테이블에 긴 쿼리를 금지한다. 리컨실러와 관리 API는 작은 청크·페이지로 나눠 읽고, 조사 목적의 임의 조회는 로그 DB([4.5](#s-4-5))나 별도 복제본에서 한다.
- 아카이브 DDL(시즌 백업 분리 EXCHANGE)은 1시간 주기 잡이 실행한다. 위의 짧은 `lock_wait_timeout`으로 시도하고 못 잡으면 다음 주기에 다시 한다. 실행 시간대는 따로 지정하지 않는다 — EXCHANGE는 데이터를 옮기지 않아 즉시 끝난다([8.2](#s-8-2)).
- 마이그레이션에 운영 테이블 대량 데이터 변경(backfill)을 넣지 않는다. 필요하면 청크 단위 별도 잡으로 실행한다.
- 운영 테이블 스키마 변경은 `ALGORITHM=INSTANT`로 처리되는 것을 우선한다. 그렇지 않은 변경(인덱스 추가, 타입 변경 등)은 소요 시간을 측정해 점검 시간 안에 끝나는지 확인한다.

### <a id="s-11-2"></a>11.2 동적 SQL 제한

- 모든 DB 로직은 SP로 작성한다. SP 이름은 개발 컨벤션의 대문자 표기를 따른다.
- MySQL은 DDL 식별자에 변수를 받지 않으므로 파티션 DDL에는 동적 SQL이 불가피하다.
- `PREPARE`를 사용하는 SP는 **`SP_EXEC_DDL` 하나**로 한정한다. 로그 DB도 자기 `SP_EXEC_DDL` 하나만 둔다 (DB마다 하나, [D-48](02_DECISIONS.md#d-48)).

| SP | 역할 | 호출 |
| --- | --- | --- |
| `SP_EXEC_DDL(sql)` | 유일한 PREPARE 실행 지점, 감사 로그 기록. `SQL SECURITY INVOKER` ([D-51](02_DECISIONS.md#d-51)) | 관리 SP 내부 |
| `SP_PARTITION_ADD(rid, sno)` | 두 파티션 테이블(entry, submit_key)에 시즌 파티션 추가. 이미 있으면 건너뜀 | 앱 |
| `SP_SETTLING_EXCHANGE(rid, sno)` | SETTLING의 DDL 단계를 상태를 보고 진행: 꺼내기와 정렬 컬럼·인덱스 추가, 또는 둘 제거와 `WITHOUT VALIDATION` 되돌리기. 단계 반환 ([7.3](#s-7-3), [8.6](#s-8-6)) | 앱 |
| `SP_PARTITION_EXCHANGE(code, rid, sno)` | 분리 조건([8.2](#s-8-2))을 다시 확인한 뒤 백업 테이블 생성 후 교환. 파티션이 비어 있으면 교환하지 않음 (재실행 시 되돌아감 방지) | 앱 |
| `SP_PARTITION_DROP(code, rid, sno)` | 파티션이 비어 있고 시즌이 SETTLED(또는 시즌 행 없음)일 때만 삭제 | 앱 |
| `SP_LOG_PARTITION_ADD(ahead_days)` | 로그 DB. `log_ranking_submit` 일 파티션을 DB 기준 오늘 + `ahead_days`(0\~31)까지 생성 (호출당 최대 64일). 재구성 전 `p_max` 행 여부 반환 | 앱 |
| `SP_LOG_PARTITION_ARCHIVE(retention_days)` | 로그 DB. DB 기준 오늘 - `retention_days`(1 이상)보다 앞선 가장 오래된 일 파티션을 월 테이블로 이동 (호출당 하루, 중단 지점부터 이어서) | 앱 |
| `SP_LOG_ARCHIVE_DROP(archive_months)` | 로그 DB. 끝난 지 `archive_months`(1 이상)개월이 지난 가장 오래된 월 테이블 삭제 (호출당 하나) | 앱 |

- 대상 코드(`code`, TINYINT): 1 = `ranking_entry`, 2 = `ranking_submit_key`
- SP의 RESULT 코드는 `src/core/codes.ts`의 `SpResult`이며 API 응답 코드로 그대로 나간다([10.3](#s-10-3)). 관리 SP는 1001\~1016, `SP_SUBMIT_SCORE`는 1101\~1107(4.1의 결과 표, 하드 검증 거부는 사유별 1105\~1107), API 키 SP는 1201\~1202, 조회 SP는 1301, 관리 계정 SP는 1401\~1407, 관리 랭킹 SP는 1501\~1503, 제재 SP는 1601\~1604, 검수·전달 조작 SP는 1701\~1703이다. 1007, 1008은 사람이 확인해야 하는 상태라 알린다.
- 관리 SP는 상태를 관측해 다음 단계만 실행하므로 같은 인자로 다시 호출해도 안전하다.
- 관리 SP는 `ranking_id`, `season_no`를 `INT UNSIGNED`로, 대상 테이블은 코드로만 받아 SP 안에서 이름을 조립한다. 문자열을 받아 DDL에 넣지 않기 위해서다.
- 데이터 경로 SP(제출, 조회, 결과 적재, 보상)는 전부 정적 SQL이다.

**오류 처리**

| 구분 | 방식 |
| --- | --- |
| `SP_EXEC_DDL` (내부 헬퍼) | 실행 전 감사 로그 행 기록 → 실행 → 결과 갱신. 실패 시 `DEALLOCATE`, 감사 로그에 오류 기록 후 `RESIGNAL` |
| 앱이 호출하는 SP | 컨벤션 RESULT 규약. 관리 SP는 헬퍼의 예외를 받아 `50001`로 반환 |

헬퍼가 RESULT를 SELECT하면 호출한 SP에서 결과셋이 이중으로 나가므로, 헬퍼는 예외로만 실패를 알린다. DDL은 암묵적으로 커밋되므로 감사 로그는 실행 전에 먼저 기록한다.

`RESULT 0`을 보낸 뒤 데이터 SELECT가 실패하면 EXIT HANDLER의 50001이 두 번째 결과셋으로 나간다. 데이터 결과셋에는 `RESULT` 컬럼이 없으므로, 앱(`callSp`)은 두 번째 결과셋 첫 행의 `RESULT = 50001`도 DB 오류로 처리한다. 오류 행을 데이터로 쓰면 조용히 틀리기 때문이다.

### <a id="s-11-3"></a>11.3 잡 실행

- 모든 잡은 실제 상태를 관측해 다음 단계를 판단하고 멱등하게 실행한다.
- `GET_LOCK`으로 잡별 단일 실행을 보장한다. 워커가 여러 대여도 잡은 한 곳에서만 돈다. 워커 스케일아웃은 처리량이 아니라 가용성(한 대가 죽어도 이어받음)을 위한 것이다.
- 관리 API의 랭킹 수정도 스케줄러 락(`podium:schedule`)을 잡는다. 잡과 달리 즉시 포기하지 않고 최대 3초 기다린다. 사람이 누른 요청이라 잠깐 기다리는 편이 낫다([2.8](#s-2-8)).
- `GET_LOCK`은 커넥션에 묶이므로, 락 헬퍼는 풀에서 **전용 커넥션**을 받아 작업이 끝날 때까지 반납하지 않는다. 헬퍼는 획득 → 작업 → `RELEASE_LOCK` → 반납을 보장한다.
- 락 헬퍼는 SP를 거치지 않고 `GET_LOCK`을 직접 호출한다. 마이그레이션 러너(`npm run migrate`)가 SP 생성 전에도 사용해야 하기 때문이며, 컨벤션(DB 접근은 SP)의 예외다.
- 커넥션이 끊기거나 MySQL이 페일오버되면 락이 풀려 다른 워커가 같은 잡을 시작할 수 있다. 장시간 잡은 청크마다 `IS_USED_LOCK(name) = CONNECTION_ID()`로 보유를 확인하고, 아니면 즉시 중단한다.
- 파괴적 작업(DROP) 직전 건수를 검증하고, 불일치 시 실행하지 않는다.
- 다음 시즌 파티션은 여러 주기 앞서 생성한다.
- 재시도로 해결되지 않으면 알림을 보낸다.

### <a id="s-11-4"></a>11.4 운영 관리 테이블

| 테이블 | 용도 |
| --- | --- |
| `log_ddl_audit` | `SP_EXEC_DDL` 실행 SQL, 시작·종료 시각, 오류 정보 |
| `job_state` | 잡별 동기화 시각(리컨실러 등), 마지막 실행 시각 |
| `instance_heartbeat` | 실행 중인 API·워커·관리 API 인스턴스 (`instance_id`, `process_type`, `app_version`, `last_seen_at`) |

- 인스턴스는 기동 후 주기적으로(예: 10초) 하트비트를 갱신하고(`SP_UPSERT_INSTANCE_HEARTBEAT`), 정상 종료 시 자기 행을 삭제한다(`SP_DELETE_INSTANCE_HEARTBEAT`). 최근 30초 안의 하트비트를 살아 있는 인스턴스로 본다.
  30초는 주기의 3배다. 한두 번의 누락(네트워크 지연 등)은 살아 있는 것으로 본다.
- `last_seen_at`은 SP가 DB 시각(`UTC_TIMESTAMP(3)`)으로 기록하고 migrate도 DB 시각으로 비교한다. 호스트마다 시계가 달라도 판정이 틀어지지 않는다.
- 첫 하트비트 기록이 실패하면 기동하지 않는다. 하트비트 없이 뜬 인스턴스는 migrate 검사에 보이지 않아, 중지 없이 migrate가 실행될 수 있기 때문이다.
- 정상 종료 순서는 처리 중단(요청 수신 중지, 진행 중 요청 마무리, 재조회 정지, Redis 연결 종료, 진행 중 제출 이력 적재 대기 후 로그 DB 풀 종료) → 하트비트 삭제 → 메인 DB 풀 → 로거다. 처리가 멈춘 뒤에 지워야 migrate가 아직 일하는 인스턴스를 놓치지 않는다. 종료 신호가 겹치거나 처리 중단이 실패해도 하트비트 삭제는 반드시 실행한다.
- `instance_id`는 프로세스 기동마다 생성하는 UUID다. PID는 재사용되어 다른 인스턴스의 행을 덮어쓸 수 있다.
- 비정상 종료로 남은 행은 하트비트 루프가 `last_seen_at`이 1시간 넘게 지난 행을 함께 삭제해 정리한다.

이 세 테이블은 `podium_de` DB에 둔다. `log_ddl_audit`는 `SP_EXEC_DDL` 안에서 기록해야 하기 때문이다. 제출 이력은 로그 DB `podium_de_log`에 둔다 ([4.5](#s-4-5)).

**보관 정리 감시**

정리 잡이 조용히 멈추면 결국 디스크가 찬다. 사람이 알아채는 데 의존하지 않고 알린다.

| 조건 | 대상 |
| --- | --- |
| `history_retention`보다 오래된 백업 테이블이 존재 | 메인 DB 시즌 백업 테이블 |
| 잡 마지막 성공(`job_state.last_run_at`)이 주기의 3배(3시간)보다 오래됨 | 백업 분리, 로그 정리 |
| `p_max`에 행이 있음 | 로그 DB 일 파티션 생성 실패 |

- 디스크 사용률 알림은 설치 환경(인프라 모니터링)에 둔다.
- `p_max` 감시는 로그 정리 잡이 재구성 전에 확인해 경고 로그로 남긴다. 오래된 백업 테이블은 백업 분리 잡이 확인한다([8.3](#s-8-3)). 두 잡의 정체는 감시 잡 하나가 함께 확인한다 ([4.5](#s-4-5)).
- 로그 DB 기록 실패는 비율로 재지 않는다. 연결 장애는 `log db unreachable`/`recovered` 한 쌍으로, 개별 실패는 `submit log write failed` 한 줄씩으로 남는다 (05_TROUBLESHOOTING 1.4).
- 감시는 경고 로그까지 남긴다. 메신저 등으로 전달하는 것과 워커 프로세스 자체의 정지 감지는 설치 환경(로그 수집·인프라 모니터링)의 몫이다.

```sql
CREATE TABLE `log_ddl_audit` (
    `log_ddl_audit_id`    BIGINT          UNSIGNED    NOT NULL    AUTO_INCREMENT    COMMENT '감사 로그 ID',
    `sql_text`            TEXT                        NOT NULL                      COMMENT '실행한 DDL',
    `status`              TINYINT         UNSIGNED    NOT NULL                      COMMENT '상태 (0:RUNNING 실행 중 또는 중단, 1:SUCCEEDED 성공, 2:FAILED 실패) [codes.DdlAuditStatus]',
    `started_at`          DATETIME(3)                 NOT NULL                      COMMENT '실행 시작 시각 (UTC)',
    `finished_at`         DATETIME(3)                             DEFAULT NULL      COMMENT '실행 종료 시각 (UTC, NULL:실행 중 또는 중단)',
    `sql_state`           CHAR(5)                                 DEFAULT NULL      COMMENT '실패 시 SQLSTATE',
    `error_no`            INT             UNSIGNED                DEFAULT NULL      COMMENT '실패 시 MySQL 에러 번호',
    `error_message`       VARCHAR(512)                            DEFAULT NULL      COMMENT '실패 시 에러 메시지',
    PRIMARY KEY (`log_ddl_audit_id`),
    KEY `ix_started_at` (`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='SP_EXEC_DDL 실행 감사 로그';
```

- 실행 전에 `status = 0`으로 행을 기록하고, 실행 후 성공(1) 또는 실패(2)와 오류 정보를 갱신한다. `status = 0`으로 남은 행은 실행 중 중단된 것이다.

```sql
CREATE TABLE `job_state` (
    `job_name`       VARCHAR(64)                NOT NULL                    COMMENT '잡 이름 (예: reconciler)',
    `ranking_id`     INT            UNSIGNED    NOT NULL                    COMMENT '대상 랭킹 ID (0:랭킹 무관, FK 없음)',
    `season_no`      INT            UNSIGNED    NOT NULL                    COMMENT '대상 시즌 번호 (0:시즌 무관, FK 없음)',
    `synced_at`      DATETIME(3)                            DEFAULT NULL    COMMENT '동기화 시각 (UTC, 리컨실러는 이 시각까지 바뀐 행을 Redis에 맞춤)',
    `last_run_at`    DATETIME(3)                            DEFAULT NULL    COMMENT '마지막 실행 시각 (UTC)',
    `updated_at`     DATETIME(3)                NOT NULL                    COMMENT '행 갱신 시각 (UTC)',
    PRIMARY KEY (`job_name`, `ranking_id`, `season_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='워커 잡별 진행 상태';
```

- 리컨실러 동기화 시각은 정산 시작 조건([7.1](#s-7-1))에서 시즌별로 비교하므로 키에 `(ranking_id, season_no)`를 둔다. 랭킹과 무관한 잡은 `(0, 0)`을 쓴다.

```sql
CREATE TABLE `instance_heartbeat` (
    `instance_id`     CHAR(36)       CHARACTER SET ascii COLLATE ascii_bin    NOT NULL        COMMENT '인스턴스 ID (기동마다 생성하는 UUID)',
    `process_type`    TINYINT        UNSIGNED                                 NOT NULL        COMMENT '프로세스 유형 (1:API, 2:WORKER 워커, 3:ADMIN 관리 API) [codes.ProcessType]',
    `app_version`     VARCHAR(32)                                             NOT NULL        COMMENT '실행 중인 패키지 버전 (package.json version)',
    `last_seen_at`    DATETIME(3)                                             NOT NULL        COMMENT '마지막 하트비트 시각 (UTC, DB 시각)',
    PRIMARY KEY (`instance_id`),
    KEY `ix_last_seen_at` (`last_seen_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='실행 중인 API·워커 인스턴스 하트비트';
```

### <a id="s-11-5"></a>11.5 마이그레이션

- **테이블:** 버전 마이그레이션. 버전 테이블과 체크섬으로 관리한다. 적용 후 내용이 바뀐 버전 파일은 오류로 처리한다. 파일 하나에는 DDL 구문 하나만 둔다 (DDL은 암묵적 커밋이라 여러 구문이면 일부만 적용된 채 남을 수 있다).
- **SP:** 반복 마이그레이션. 체크섬이 바뀌면 DROP 후 CREATE한다.
- **Function:** SP와 같은 반복 마이그레이션이다. SP가 부르므로 테이블 → Function → SP 순으로 적용한다. binlog가 켜진 MySQL은 `log_bin_trust_function_creators = 1`이어야 migrate 계정이 Function을 만들 수 있다 ([D-80](02_DECISIONS.md#d-80)).
- 통합 SQL 파일은 두지 않는다. 같은 내용을 두 곳에서 관리하지 않기 위해서다.
- 상태·구분값은 ENUM 대신 `TINYINT UNSIGNED` 코드로 저장한다. 값의 의미는 `src/core/codes.ts`의 const에서만 관리하고, 컬럼 COMMENT에 코드→의미 매핑과 const 이름을 함께 적는다 ([D-46](02_DECISIONS.md#d-46)). 이 문서 본문의 상태 이름(OPEN, PENDING 등)은 해당 const 키를 가리킨다.
- 이 문서의 DDL은 `database/tables/`의 최종 스키마와 같게 유지한다. 테이블 변경 마이그레이션을 추가하면 해당 절의 DDL도 함께 고친다. 테이블 추가나 관계 변경은 [04_SCHEMA](04_SCHEMA.md)의 목록과 ERD에도 반영한다.
- **적용은 `npm run migrate`로만 한다.** API와 워커는 기동 시 적용하지 않고 확인만 한다.
- **DB별 디렉터리:** 메인은 `database/{tables,functions,procedures}`, 로그 DB는 `database_log/{tables,procedures}`. 각 DB에 자기 `schema_migration`을 둔다.
- `npm run migrate`는 `podium:migrate` 락(메인 DB) 하나 안에서 메인 → 로그 DB 순으로 적용한다. 하트비트 검사는 메인 DB에서 한 번, 역행 검사는 DB마다 한다.
- 기동 시 확인: 메인 불일치는 기동 거부. 로그 DB는 접속되면 확인해 불일치 시 기동 거부, 네트워크 문제로 접속 불가면 경고 후 기동(로그는 유실 허용). 계정·DB 이름 오류(MySQL 오류 1044, 1045, 1049)는 설정 실수라 기동 거부.
- 로그 DB 접속 정보와 계정은 메인과 별도이며 필수다. 비었을 때 메인 값으로 대체하지 않는다 ([D-48](02_DECISIONS.md#d-48)).
- `SP_EXEC_DDL`은 DB마다 하나다. 로그 DB의 파티션 이름은 `DATE` 파라미터로만 조립한다.
- 컨벤션과 설계가 충돌하면 컬럼·키 구조는 설계를, 표기 규칙(COMMENT, 헤더 주석, charset/collation, 인덱스 이름)과 SP 이름은 컨벤션을 따른다.
- 로그성 테이블(쌓기만 하는 이력·감사 기록)은 `log_` 접두어를 붙인다: `log_ranking_submit`, `log_ddl_audit`. 멱등 키(`ranking_submit_key`)처럼 처리에 쓰는 테이블은 해당하지 않는다.
- 식별자 컬럼(`member_id`, `request_id`, `ranking_code`, `reward_code`, `rule_code`)은 `utf8mb4_bin`이다. 대소문자를 구분하지 않으면 다른 식별자가 하나로 합쳐진다.

**기동 시 확인**

```text
하트비트 기록 → GET_LOCK('podium:migrate') → 스키마 확인 → RELEASE_LOCK
확인 실패 시 하트비트 행 삭제 후 종료
```

- 기동은 migrate 락을 **최대 10초** 기다리며, 못 잡으면 기동에 실패한다. 실패 메시지는 migrate 실행 중인지 확인하도록 안내한다. 중단 패치 절차를 따르면 발생하지 않는다.

- 스키마 확인은 버전 번호가 아니라 패키지의 SQL 파일 목록·체크섬과 DB 적용 기록을 통째로 비교한다.
- 적용 기록은 `SP_GET_SCHEMA_STATE`로 읽는다(RESULT 0 + `script_name`, `checksum` 행). 앱 계정은 테이블에 직접 접근할 수 없기 때문이다. 이 SP가 없으면(errno 1305) migrate가 필요하다고 안내하고 기동을 거부한다.
- **하트비트 기록이 락 획득보다 먼저**여야 한다. 그래야 기동과 migrate가 겹쳐도 둘 중 하나는 반드시 거부된다. 기동이 락을 먼저 잡으면 이후 migrate가 하트비트를 보고 거부하고, migrate가 먼저 잡으면 기동은 적용이 끝난 뒤 스키마 불일치로 거부된다. 순서가 바뀌면 migrate가 하트비트를 검사한 직후에 구버전이 떠도 막지 못한다.

**migrate 거부 조건**

```text
GET_LOCK('podium:migrate') → 하트비트 검사 → 역행 검사 → 적용 → RELEASE_LOCK
```

- 살아 있는 인스턴스 하트비트가 있음 (중지 없이 실행 방지). 강제 실행 옵션은 두지 않는다.
- DB에 적용 기록이 있는 테이블 버전 파일이 현재 패키지에 없음 (테이블 변경이 포함된 롤백 실수를 자동 차단)
- DB에 기록된 `package.json` version보다 낮은 패키지 (SP만 바뀐 롤백 실수 차단)
- 마이그레이션 러너 세션의 `lock_wait_timeout`은 짧게(2초) 잡고 재시도한다.

**규칙: DB 변경이 있는 배포는 `package.json` version을 올린다.** SP만 바뀐 경우 파일 목록으로는 신구를 판단할 수 없어 version 비교에 의존한다. 올리지 않으면 역행 검사가 같은 버전으로 보고 통과시킨다.

| 실수 | 차단 |
| --- | --- |
| 인스턴스를 내리지 않고 migrate | 하트비트 검사 |
| migrate 없이 새 버전 기동 | 기동 시 스키마 확인 |
| migrate 하트비트 검사 직후 구버전 기동 | 기동·migrate 락 공유 + 하트비트 선기록 |
| 구버전 패키지로 migrate (테이블 변경 포함) | 미지의 테이블 버전 검사 |
| 구버전 패키지로 migrate (SP만 변경) | package version 역행 검사 |

### <a id="s-11-6"></a>11.6 배포

배포 단위는 빌드된 tarball(`npm run package`)이고, 서버에서는 빌드하지 않는다 ([D-84](02_DECISIONS.md#d-84)).

앱의 MySQL 접속(메인·로그 DB)은 항상 TLS다. 호스트가 루프백이 아니면 `DB_SSL_CA`·`DB_LOG_SSL_CA`에 CA 인증서 경로가 있어야 기동하고, 루프백은 CA 없이 암호화만 한다 ([D-86](02_DECISIONS.md#d-86)).

| 배포 유형 | 방식 |
| --- | --- |
| DB 변경 없음 (앱 코드만) | 롤링 무중단 |
| DB 변경 있음 (테이블, SP) | 중단 패치: 전체 중지 → migrate → 기동 |

**DB 변경 패키지를 실수로 롤링했을 때**

| 보장 | 성립 조건 |
| --- | --- |
| 데이터 안전 (틀린 스키마로 서비스하지 않음) | 항상. 기동 시 스키마 확인이 도구와 무관하게 기동을 거부한다 |
| 가용성 (구버전이 계속 서비스) | 실패한 배포를 **멈추는** 롤링 도구일 때만. 예: Kubernetes RollingUpdate는 새 Pod가 Ready가 되지 않으면 진행을 멈춘다 (미검증) |

- **pm2는 가용성을 보장하지 않는다 (실험 확인).**
  - `pm2 reload --wait-ready`는 새 프로세스가 ready를 보내지 않아도 `listen_timeout`이 지나면 구버전을 내린다. 기다리기만 할 뿐 멈추지 않으며, 실험에서 약 32초 뒤 전체 중단되었다.
  - fork 모드에서는 reload가 재시작으로 동작해 구버전이 바로 내려간다.
  - 따라서 **DB 변경 패키지에는 pm2 reload를 금지하고 `upgrade`만 사용한다.** pm2 reload는 DB 변경이 없는 패키지에만 쓴다.
- 실패한 배포를 멈추지 않는 롤링 방식은 DB 변경 여부를 확인한 뒤에만 사용한다.
- **준비 신호:** API, 워커, 관리 API는 기동 확인을 통과한 뒤(API와 관리 API는 listen 성공 후) `process.send('ready')`를 보낸다. API는 `GET /health`로 기동 확인 통과 여부를 반환한다. pm2는 `--wait-ready`, 로드밸런서·오케스트레이터는 `/health`를 사용한다.

- DB 변경이 있는 배포는 **게임 점검 시간**에 맞추는 것을 원칙으로 한다. 게임이 내려가 있으면 스코어 제출이 없으므로 랭킹 서버 중지의 영향이 없다.
- 중단 중에도 시즌 마감은 시각으로 정해지고, 정산·아카이브는 DB의 실제 상태를 보고 진행하므로 기동 후 밀린 단계부터 이어서 처리한다.
- 랭킹 서버만 단독으로 중단하는 경우, 게임 서버는 제출을 보관했다가 같은 `requestId`, `seasonNo`로 재시도한다. 그사이 시즌이 끝났으면 `SEASON_MISMATCH`로 정리된다.

**upgrade 스크립트 (`npm run upgrade`)**

```text
1. UPGRADE_STOP_CMD 실행
2. 살아 있는 하트비트가 없어질 때까지 대기 (타임아웃 시 남은 인스턴스 출력 후 중단)
3. migrate
4. UPGRADE_START_CMD 실행
5. 기대 구성(API 수, 워커 수, 관리 API 수)만큼 새 app_version 하트비트 확인 (타임아웃 시 실패, 종료 코드 1)
```

- 프로세스 중지·기동 명령은 환경(pm2, systemd, Docker 등)마다 다르므로 환경 변수로 주입한다. 스크립트는 환경과 무관하다.
- 명령 미설정 시 1단계 전에 중단하고 설정 방법을 안내한다.

## <a id="s-12"></a>12. 구현 범위와 순서

### <a id="s-12-1"></a>12.1 1차 범위

- 갱신 규칙: BEST, SUM
- 랭킹 유형: 시즌, 이벤트, 영구
- 정산 전 과정, 보상 일괄 전달, 제재 처리, 시즌 Top N 조회
- 하드 검증, 소프트 탐지(속도, 순위 급등, BEST 급등, 하드 검증 거부), 어뷰징 포인트
- 자가 복구 L1\~L3

### <a id="s-12-2"></a>12.2 2차 이후

- LATEST
- 늦은 제출 허용 (`late_submit_grace`)
- 2차 정렬 기준 (달성 시각 외)
- 친구·길드 랭킹 조회
- 분포 기반 이상치 탐지, 섀도 보드
- 탈퇴 유저 가명화
- 보상 준비 완료 웹훅 (DELIVERING 진입 신호, [7.7](#s-7-7))
- 기간 제재 (n시즌, 미래 시즌 번호로 등록)

### <a id="s-12-3"></a>12.3 구현 순서

1. 스키마, 파티션 관리 SP, 스코어 적재 SP
2. API 인증, 제출 API, Redis 반영, 순위 조회 → 부하 테스트
3. 자가 복구 (리컨실러, 센티넬, 재구축)
4. 시즌 스케줄러 (생성, 상태 전이, 정산, 전달)
5. 아카이브 로테이션 (시즌 백업 테이블, 로그 DB 월 테이블 아카이브)
6. Anti-cheat, 운영 도구(관리 API·GM 인증), 설치 패키징
   1. 관리 API 기반 (계정·세션·감사 로그, [D-74](02_DECISIONS.md#d-74))
   2. 랭킹 등록·수정 ([2.7](#s-2-7), [2.8](#s-2-8))
   3. 제재 ([7.8](#s-7-8))
   4. 검수·전달 조작 ([7.5](#s-7-5), [7.7](#s-7-7))
   5. 소프트 탐지 ([9.2](#s-9-2))
   6. `reward_held` 정리
   7. 설치 패키징
7. 운영 웹 프론트엔드 (`web/`, React+Vite, 관리 API가 제공, [D-85](02_DECISIONS.md#d-85))
   1. 로그인·셸 (비밀번호 변경 강제, 역할별 메뉴)
   2. 랭킹 (목록·등록·수정, 시즌 이력)
   3. 검수·전달 (검수 목록, 보류·해제·조기 확정, 강제 종료, 보상 공백 표시 [D-69](02_DECISIONS.md#d-69))
   4. 제재 (등록·해제·목록)
   5. 계정·감사 로그
