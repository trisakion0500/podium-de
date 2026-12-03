/**
 * 개발용 더미 데이터를 관리 API로 넣는다. 운영 웹 화면을 손으로 확인할 때 쓴다(회귀 테스트와 무관).
 * API를 거치므로 등록 검증과 감사 로그가 운영과 같다. 관리 API(`npm run start:admin`)가 떠 있어야 한다.
 *
 *   npm run seed      랭킹 3개 (주간 BEST, 일간 SUM, 8시간 FIXED ASC·PAUSED), 지금 + 5분 시작
 *
 * 아이디·비밀번호는 실행 중에 입력받는다(비밀번호는 화면에 표시하지 않고 어디에도 남기지 않는다). operator 이상 계정이 필요하다.
 * 랭킹 코드 끝에 실행 시각을 붙여 여러 번 실행해도 겹치지 않는다. 랭킹은 지우는 API가 없으므로 필요 없으면 ENDED로 바꾼다.
 * 검수·전달·제재 화면용 데이터(시즌 진행, 점수 제출)는 7단계 해당 화면에서 추가한다.
 * @author trisakion
 */
import readline from 'node:readline';

try {
    process.loadEnvFile('.env');
} catch {
    // .env가 없으면 기본 포트
}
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
            rankingCode: `dummy-weekly-${tag}`, name: '더미 주간 스테이지 (BEST)', updateRule: 1, sortOrder: 1, scoreMax: 100_000_000, timeUnit: 2,
            timezone: 'Asia/Seoul', startAt: iso(start), cycleType: 2, settleDelay: 600, reviewPeriod: 86_400, historyRetention: 90,
            tiers: [
                { tierNo: 1, rangeType: 1, rangeFrom: 1, rangeTo: 1, rewardCode: 'WEEKLY_1ST' },
                { tierNo: 2, rangeType: 1, rangeFrom: 2, rangeTo: 10, rewardCode: 'WEEKLY_TOP10' },
                { tierNo: 3, rangeType: 2, rangeFrom: 1, rangeTo: 10, rewardCode: 'WEEKLY_TOP10PCT' },
            ],
        },
        {
            rankingCode: `dummy-daily-sum-${tag}`, name: '더미 일간 누적 (SUM)', updateRule: 2, sortOrder: 1, scoreMax: 1_000_000_000, timeUnit: 2,
            timezone: 'Asia/Seoul', startAt: iso(start), cycleType: 1, settleDelay: 600, reviewPeriod: 3_600, historyRetention: 30,
            maxDelta: 1000, maxSubmitPerMin: 60,
            suspicionConfig: { rules: { VELOCITY: { weight: 30, maxPerHour: 50_000 }, REJECTED: { weight: 10 } } },
            tiers: [{ tierNo: 1, rangeType: 1, rangeFrom: 1, rangeTo: 3, rewardCode: 'DAILY_TOP3' }],
        },
        {
            rankingCode: `dummy-fixed-asc-${tag}`, name: '더미 8시간 타임어택 (ASC, PAUSED)', status: 2, updateRule: 1, sortOrder: 2, scoreMax: 1_000_000, timeUnit: 1,
            timezone: 'Asia/Seoul', startAt: iso(start), endAt: iso(new Date(start.getTime() + 7 * 86_400_000)), cycleType: 4, cycleValue: 28_800,
            settleDelay: 600, reviewPeriod: 3_600, historyRetention: 0,
        },
    ];
}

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
