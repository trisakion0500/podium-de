/**
 * 개발용 더미 데이터를 관리 API로 넣는다. 운영 웹 화면을 손으로 확인할 때 쓴다(회귀 테스트와 무관).
 * API를 거치므로 등록 검증과 감사 로그가 운영과 같다. 관리 API(`npm run start:admin`)가 떠 있어야 한다.
 *
 *   npm run seed         랭킹 3개 (주간 BEST, 일간 SUM, 8시간 FIXED ASC·PAUSED), 지금 + 5분 시작
 *   npm run seed:review  검수·전달 화면용 랭킹 1개 (DELIVERING·REVIEW 시즌, 보상 공백). DB에 직접 넣는다
 *   npm run seed:clean   코드가 dummy-로 시작하는 랭킹을 모두 지운다 (목록을 보여 주고 확인받는다)
 *
 * 아이디·비밀번호는 실행 중에 입력받는다(비밀번호는 화면에 표시하지 않고 어디에도 남기지 않는다). operator 이상 계정이 필요하다.
 * 랭킹 코드 끝에 실행 시각을 붙여 여러 번 실행해도 겹치지 않는다.
 * 지우기는 랭킹 삭제 API가 없어 회귀 테스트의 clean()과 같은 순서로 DB(migrate 계정)·Redis를 직접 지운다. 개발 DB 전용이고 npm run build가 먼저 필요하다.
 * 검수·전달 데이터도 같은 이유로 DB에 직접 넣는다(--review). 감사 로그는 남긴다(누가 언제 등록했는지 기록).
 * 제재 화면용 데이터는 7단계 해당 화면에서 추가한다.
 * @author trisakion
 */
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
try {
    process.loadEnvFile('.env');
} catch {
    // .env가 없으면 기본 포트
}
/** 더미 랭킹 코드 접두어. 지우기는 이 접두어로만 찾는다 */
const DUMMY_PREFIX = 'dummy-';
const BASE = `http://localhost:${process.env.ADMIN_PORT || 3200}/admin/v1`;
const SESSION_COOKIE = '__Host-podium_admin';

/**
 * 터미널에서 한 줄 입력받는다.
 * @param question 질문
 * @param hidden 입력을 화면에 표시하지 않는다 (비밀번호)
 * @returns 입력
 */
function ask(question, hidden = false) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden)
        rl._writeToOutput = (s) => { if (s.startsWith(question)) process.stdout.write(question); };
    return new Promise((resolve) => rl.question(question, (answer) => {
        rl.close();
        if (hidden)
            process.stdout.write('\n');
        resolve(answer);
    }));
}

/**
 * 관리 API를 부른다. Origin을 보내지 않으므로 ADMIN_ORIGINS와 무관하다.
 * @param method HTTP 메서드
 * @param path /admin/v1 뒤 경로
 * @param body JSON 바디
 * @param cookie 세션 쿠키 (name=value)
 * @returns { data, res } (실패면 예외)
 */
async function call(method, path, body, cookie) {
    const res = await fetch(BASE + path, {
        method,
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    if (json.result !== 0)
        throw new Error(`${method} ${path}: ${json.message} (${json.result})`);
    return { data: json.data, res };
}

/**
 * 더미 랭킹 정의. 서로 다른 갱신 규칙·정렬·주기·상태를 하나씩 넣는다.
 * @param tag 코드 접미어
 * @param start 시작 시각
 * @returns 등록 바디 목록
 */
function rankings(tag, start) {
    const iso = (d) => d.toISOString();
    return [
        {
            rankingCode: `${DUMMY_PREFIX}weekly-${tag}`, name: '더미 주간 스테이지 (BEST)', updateRule: 1, sortOrder: 1, scoreMax: 100_000_000, timeUnit: 2,
            timezone: 'Asia/Seoul', startAt: iso(start), cycleType: 2, settleDelay: 600, reviewPeriod: 86_400, historyRetention: 90,
            tiers: [
                { tierNo: 1, rangeType: 1, rangeFrom: 1, rangeTo: 1, rewardCode: 'WEEKLY_1ST' },
                { tierNo: 2, rangeType: 1, rangeFrom: 2, rangeTo: 10, rewardCode: 'WEEKLY_TOP10' },
                { tierNo: 3, rangeType: 2, rangeFrom: 1, rangeTo: 10, rewardCode: 'WEEKLY_TOP10PCT' },
            ],
        },
        {
            rankingCode: `${DUMMY_PREFIX}daily-sum-${tag}`, name: '더미 일간 누적 (SUM)', updateRule: 2, sortOrder: 1, scoreMax: 1_000_000_000, timeUnit: 2,
            timezone: 'Asia/Seoul', startAt: iso(start), cycleType: 1, settleDelay: 600, reviewPeriod: 3_600, historyRetention: 30,
            maxDelta: 1000, maxSubmitPerMin: 60,
            suspicionConfig: { rules: { VELOCITY: { weight: 30, maxPerHour: 50_000 }, REJECTED: { weight: 10 } } },
            tiers: [{ tierNo: 1, rangeType: 1, rangeFrom: 1, rangeTo: 3, rewardCode: 'DAILY_TOP3' }],
        },
        {
            rankingCode: `${DUMMY_PREFIX}fixed-asc-${tag}`, name: '더미 8시간 타임어택 (ASC, PAUSED)', status: 2, updateRule: 1, sortOrder: 2, scoreMax: 1_000_000, timeUnit: 1,
            timezone: 'Asia/Seoul', startAt: iso(start), endAt: iso(new Date(start.getTime() + 7 * 86_400_000)), cycleType: 4, cycleValue: 28_800,
            settleDelay: 600, reviewPeriod: 3_600, historyRetention: 0,
        },
    ];
}

/**
 * DB를 직접 다루는 명령(--clean, --review)이 쓰는 빌드 결과 모듈
 * @returns createPool, withLock, callSp, config, SCHEDULE_LOCK
 */
async function devModules() {
    const root = new URL('../dist/', import.meta.url).href;
    const { createPool, withLock, callSp } = await import(root + 'core/db.js');
    const { config } = await import(root + 'core/config.js');
    const { SCHEDULE_LOCK } = await import(root + 'worker/scheduler.js');
    return { createPool, withLock, callSp, config, SCHEDULE_LOCK };
}

/**
 * 검수·전달 화면용 랭킹 하나를 DB에 직접 넣는다. 시즌이 끝나 검수에 들어가려면 하루가 걸리고 점수 제출에는 API 키가 필요해서다.
 * 정의는 ENDED라 스케줄러가 시즌을 더 만들지 않는다. 시즌 1은 DELIVERING(남은 전달 2건), 시즌 2는 REVIEW(참가 10명, 검수 기간 1일)다.
 * 보상 구간은 1~2위 GOLD + 상위 41~50% SILVER라 참가 10명이면 3~4위가 보상 공백이다(D-69).
 * 제재 화면용으로 시즌 2·시즌 1·전 시즌 제재를 하나씩 넣는다.
 * 회귀 테스트 픽스처(createDefinition, createSeason)와 같은 방식이다.
 * @returns 없음
 */
async function seedReview() {
    const { createPool, withLock, callSp, SCHEDULE_LOCK } = await devModules();
    const M = createPool('MIGRATE');
    try {
        const code = `${DUMMY_PREFIX}review-${Date.now().toString(36)}`;
        const id = await withLock(M, SCHEDULE_LOCK, 30, async (conn) => {
            const q = async (sql, params = []) => (await conn.query(sql, params))[0];
            // score_max 8000 → time_bits 40 (53 − 13비트)
            const { insertId } = await q(`INSERT INTO ranking_definition (ranking_code, ranking_name, status, update_rule, sort_order, score_max, time_unit, time_bits,
                    timezone, start_at, end_at, cycle_type, cycle_value, settle_delay, wait_period, review_period, history_retention, max_delta, max_submit_per_min, created_at, updated_at)
                VALUES (?, '더미 검수·전달 (ENDED)', 3, 1, 1, 8000, 2, 40, 'Asia/Seoul', UTC_TIMESTAMP(3) - INTERVAL 3 DAY, UTC_TIMESTAMP(3) - INTERVAL 1 HOUR,
                        1, NULL, 600, 0, 86400, 30, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`, [code]);
            const tiers = [[1, 1, 1, 2, 'GOLD'], [2, 2, 41, 50, 'SILVER']];
            await q('INSERT INTO ranking_reward_tier (ranking_id, tier_no, range_type, range_from, range_to, reward_code) VALUES ?', [tiers.map((t) => [insertId, ...t])]);
            const snapshot = JSON.stringify(tiers.map(([tier_no, range_type, range_from, range_to, reward_code]) => ({ tier_no, range_type, range_from, range_to, reward_code })));
            await q(`INSERT INTO ranking_season (ranking_id, season_no, start_at, end_at, settle_at, status, review_until, participant_count, tier_snapshot) VALUES
                     (?, 1, UTC_TIMESTAMP(3) - INTERVAL 3 DAY, UTC_TIMESTAMP(3) - INTERVAL 2 DAY, UTC_TIMESTAMP(3) - INTERVAL 2 DAY, 7, UTC_TIMESTAMP(3) - INTERVAL 1 DAY, 4, ?),
                     (?, 2, UTC_TIMESTAMP(3) - INTERVAL 2 DAY, UTC_TIMESTAMP(3) - INTERVAL 1 HOUR, UTC_TIMESTAMP(3) - INTERVAL 50 MINUTE, 5, UTC_TIMESTAMP(3) + INTERVAL 1 DAY, NULL, NULL)`,
            [insertId, snapshot, insertId]);
            for (const no of [1, 2]) {
                const { result } = await callSp(conn, 'SP_PARTITION_ADD', [insertId, no]);
                if (result !== 0)
                    throw new Error(`SP_PARTITION_ADD ${insertId}/${no}: ${result}`);
            }
            const now = new Date();
            // 시즌 1(확정, 참가 4명): 1~2위 GOLD 전달 대기. SILVER 41~50%는 4명이면 0명이라 3·4위는 보상 없음(마지막 보상 뒤라 공백 아님)
            // w3은 검수 뒤 제재라 순위·보상은 그대로이고 sanctioned 표시만 붙는다(D-78)
            await q('INSERT INTO ranking_entry (ranking_id, season_no, member_id, score, achieved_at, version, updated_at, final_rank, reward_code, reward_status, sanctioned) VALUES ?',
                [[0, 1, 2, 3].map((i) => [insertId, 1, `dummy-w${i}`, 5000 - i * 100, now, 1, now, i + 1, i < 2 ? 'GOLD' : null, i < 2 ? 1 : 0, i === 3 ? 1 : 0])]);
            await q('INSERT INTO ranking_entry (ranking_id, season_no, member_id, score, achieved_at, version, updated_at, final_rank) VALUES ?',
                [Array.from({ length: 10 }, (_, i) => [insertId, 2, `dummy-n${i}`, 7000 - i * 300, now, 1, now, i + 1])]);
            // 검수 대상: n1(2위 GOLD, 포인트 70), n4(5위 SILVER, 거부 2회). n3(4위)은 공백 순위라 목록에 나오지 않는다
            const sus = (m, rule, weight) => [insertId, 2, m, rule, weight, '{}', now];
            await q('INSERT INTO ranking_suspicion (ranking_id, season_no, member_id, rule_code, weight, evidence, created_at) VALUES ?',
                [[sus('dummy-n1', 'VELOCITY', 40), sus('dummy-n1', 'RANK_JUMP', 30), sus('dummy-n3', 'VELOCITY', 50)]]);
            await q('INSERT INTO ranking_submit_key (ranking_id, season_no, request_id, member_id, input_value, rejected, created_at) VALUES ?',
                [[1, 2].map((k) => [insertId, 2, `dummy-r${k}`, 'dummy-n4', 9999, 'SCORE_RANGE', now])]);
            // 제재: n4(시즌 2, 검수 중이라 해제 가능), w3(시즌 1, 검수 뒤라 해제 1603), x0(전 시즌, 참가 기록 없음). 등록자는 SYSTEM(0)
            const excl = (no, m, reason) => [insertId, no, m, reason, 0, now];
            await q('INSERT INTO ranking_exclusion (ranking_id, season_no, member_id, reason, created_by, created_at) VALUES ?',
                [[excl(2, 'dummy-n4', '더미: 스코어 범위 거부 반복'), excl(1, 'dummy-w3', '더미: 지급 후 적발'), excl(0, 'dummy-x0', '더미: 전 시즌 제재')]]);
            return insertId;
        });
        console.log(`랭킹 등록: rankingId=${id} ${code} — 시즌 1 DELIVERING(남은 전달 2건), 시즌 2 REVIEW(3~4위 보상 공백), 제재 3건. 지우기는 npm run seed:clean`);
    } finally {
        await M.end();
    }
}

/**
 * 더미 랭킹을 지운다. 순서·대상은 tests/recovery.mjs의 clean()과 같다(행 → 파티션 → 시즌 백업 테이블 → 제출 이력 → Redis 키).
 * 스케줄러 락을 쥐고 지워 워커가 그사이 시즌·파티션을 만들지 않게 한다.
 * @returns 없음
 */
async function clean() {
    const { createPool, withLock, config, SCHEDULE_LOCK } = await devModules();
    const { createClient } = await import('redis');
    const M = createPool('MIGRATE');
    const LM = createPool('MIGRATE', 'LOG');
    const R = createClient({ url: config.redis.url, password: config.redis.password });
    await R.connect();
    try {
        const [found] = await M.query('SELECT ranking_id id, ranking_code code, ranking_name name FROM ranking_definition WHERE ranking_code LIKE ? ORDER BY ranking_id', [`${DUMMY_PREFIX}%`]);
        if (found.length === 0)
            return console.log(`지울 랭킹이 없습니다 (코드 ${DUMMY_PREFIX}*).`);
        for (const r of found)
            console.log(`  ${r.id} ${r.code} (${r.name})`);
        if ((await ask(`위 ${found.length}개 랭킹과 시즌·점수·Redis 키를 지웁니다. 계속할까요? (y/N) `)).trim().toLowerCase() !== 'y')
            return console.log('취소했습니다.');

        const ids = found.map((r) => r.id);
        await withLock(M, SCHEDULE_LOCK, 30, async (conn) => {
            const q = async (sql, params = []) => (await conn.query(sql, params))[0];
            // 정의를 먼저 지워 스케줄러·리컨실러가 다시 잡지 않게 한다
            await q('DELETE FROM ranking_definition WHERE ranking_id IN (?)', [ids]);
            for (const t of ['ranking_entry', 'ranking_submit_key']) {
                await q(`DELETE FROM ${t} WHERE ranking_id IN (?)`, [ids]);
                for (const id of ids) {
                    const ps = (await q('SELECT PARTITION_NAME n FROM information_schema.PARTITIONS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND PARTITION_DESCRIPTION LIKE ?', [t, `(${id},%`]))
                        .map((x) => '`' + x.n + '`');
                    if (ps.length)
                        await q(`ALTER TABLE ${t} DROP PARTITION ${ps.join(', ')}`);
                }
            }
            for (const t of ['ranking_season', 'ranking_reward_tier', 'ranking_season_top', 'ranking_exclusion', 'ranking_suspicion', 'job_state', 'ranking_entry_settling'])
                await q(`DELETE FROM ${t} WHERE ranking_id IN (?)`, [ids]);
            for (const { n } of await q("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME REGEXP '^ranking_(entry|submit_key)_r[0-9]+_s[0-9]+$'"))
                if (ids.includes(Number(/_r(\d+)_s/.exec(n)[1])))
                    await q(`DROP TABLE \`${n}\``);
        });
        await LM.query('DELETE FROM log_ranking_submit WHERE ranking_id IN (?)', [ids]);
        for (const id of ids)
            for await (const keys of R.scanIterator({ MATCH: `${config.redis.keyPrefix}rk:{${id}}*`, COUNT: 1000 }))
                if (keys.length)
                    await R.unlink(keys);
        console.log(`${ids.length}개 랭킹을 지웠습니다. API 캐시에서는 최대 30초 뒤 사라집니다.`);
    } finally {
        await R.quit();
        await M.end();
        await LM.end();
    }
}

/**
 * 관리 API로 더미 랭킹을 등록한다.
 * @returns 없음
 */
async function seed() {
    // 계정을 묻기 전에 관리 API가 떠 있는지 본다
    try {
        await fetch(`${BASE}/auth/me`);
    } catch {
        console.error(`관리 API(${BASE})에 연결할 수 없습니다. npm run start:admin으로 먼저 띄웁니다.`);
        process.exit(1);
    }

    const loginId = await ask('아이디: ');
    const password = await ask('비밀번호: ', true);
    const { res } = await call('POST', '/auth/login', { loginId, password });
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    try {
        const start = new Date(Date.now() + 5 * 60_000);
        start.setSeconds(0, 0);
        for (const body of rankings(Date.now().toString(36), start)) {
            const { data } = await call('POST', '/rankings', body, cookie);
            console.log(`랭킹 등록: rankingId=${data.rankingId} ${body.rankingCode} (${body.name})`);
        }
    } finally {
        await call('POST', '/auth/logout', undefined, cookie);
    }
}

await (process.argv.includes('--clean') ? clean() : process.argv.includes('--review') ? seedReview() : seed());
