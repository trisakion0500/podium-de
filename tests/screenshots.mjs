/**
 * 사용 가이드(docs/10_GUIDE.md)용 운영 웹 스크린샷을 docs/screenshots/에 찍는다. 화면이 바뀌면 다시 실행한다.
 *
 *   npm run build && npm run start:admin   (먼저 띄운다)
 *   npm run seed && npm run seed:review    (화면을 채울 더미 데이터, 한 번)
 *   npm run screenshots
 *
 * 브라우저는 내려받지 않고 설치된 Edge(없으면 Chrome)를 쓴다(playwright-core).
 * 찍는 계정은 스크립트가 DB(migrate 계정)에서 직접 만들거나 초기화하는 admin `dummy-shot`이다. 비밀번호는 이 프로세스 안에서만
 * 만들어 쓰고, 끝나면 다시 초기화해 아무도 모르는 값으로 둔다 — 사람 계정의 비밀번호가 필요 없다. 계정 목록 화면에는 다른 계정도 그대로 나온다.
 * 초기 비밀번호 화면은 dummy-gm 계정을 만들거나 초기화해서 찍고, 비밀번호 칸은 찍기 전에 가린다 — 실제 값은 파일에 남지 않는다.
 * 개발 DB 전용이고 npm run build가 먼저 필요하다.
 * @author trisakion
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
try {
    process.loadEnvFile('.env');
} catch {
    // .env가 없으면 기본 포트
}
const ORIGIN = `http://localhost:${process.env.ADMIN_PORT || 3200}`;
const OUT = 'docs/screenshots';
const SHOT_ACCOUNT = 'dummy-shot';
const DUMMY_ACCOUNT = 'dummy-gm';

const dist = new URL('../dist/', import.meta.url).href;
const { createPool, callSp } = await import(dist + 'core/db.js');
const { generatePassword, hashPassword } = await import(dist + 'admin/password.js');

/**
 * dummy-shot을 활성 admin으로 두고 새 초기 비밀번호를 건다. 초기화는 잠금을 풀고 세션을 모두 끝낸다.
 * 감사 로그는 남기지 않는다(개발 DB 전용 도구).
 * @returns 초기 비밀번호 (첫 로그인 때 바꿔야 한다)
 */
async function resetShotAccount() {
    const pool = createPool('MIGRATE');
    try {
        const password = generatePassword();
        const hash = await hashPassword(password);
        const { rows } = await callSp(pool, 'SP_GET_ADMIN_LOGIN', [SHOT_ACCOUNT]);
        const id = rows[0]?.admin_account_id;
        // 실행자 0(SYSTEM)은 SP가 admin으로 본다 (adminctl과 같다)
        const { result } = id
            ? await callSp(pool, 'SP_RESET_ADMIN_PASSWORD', [0, id, hash])
            : await callSp(pool, 'SP_INSERT_ADMIN_ACCOUNT', [0, SHOT_ACCOUNT, '스크린샷', 3, hash]);
        if (result !== 0)
            throw new Error(`${SHOT_ACCOUNT} 준비 실패 RESULT ${result}`);
        if (id && (rows[0].status !== 1 || rows[0].role !== 3)) {
            const { result: r } = await callSp(pool, 'SP_UPDATE_ADMIN_ACCOUNT', [0, id, null, 3, 1]);
            if (r !== 0)
                throw new Error(`${SHOT_ACCOUNT} 활성화 실패 RESULT ${r}`);
        }
        return password;
    } finally {
        await pool.end();
    }
}

/**
 * 설치된 브라우저를 띄운다.
 * @returns 브라우저
 */
async function launch() {
    for (const channel of ['msedge', 'chrome']) {
        try {
            return await chromium.launch({ channel });
        } catch {
            // 다음 채널
        }
    }
    throw new Error('Edge나 Chrome을 찾을 수 없습니다.');
}

try {
    const res = await fetch(`${ORIGIN}/`);
    if (!(res.headers.get('content-type') ?? '').includes('text/html'))
        throw new Error();
} catch {
    console.error(`운영 웹(${ORIGIN})에 연결할 수 없습니다. npm run build 뒤 npm run start:admin으로 먼저 띄웁니다.`);
    process.exit(1);
}

const initial = await resetShotAccount();
mkdirSync(OUT, { recursive: true });

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: 'light' });
page.on('dialog', (d) => d.accept());

/** 경로를 열고 요청이 끝날 때까지 기다린다 */
const open = async (path) => {
    await page.goto(ORIGIN + path);
    await page.waitForLoadState('networkidle');
};
/** 지금 화면을 찍는다 */
const shot = async (name) => {
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
    console.log(`${OUT}/${name}.png`);
};
/** 화면 세션으로 관리 API를 부른다 (data만) */
const get = (path) => page.evaluate(async (p) => (await (await fetch(`/admin/v1${p}`)).json()).data, path);

try {
    // 로그인 — 비밀번호를 채우기 전에 찍는다
    await open('/');
    await page.getByLabel('아이디').fill(SHOT_ACCOUNT);
    await shot('01_login');
    await page.getByLabel('비밀번호').fill(initial);
    await page.getByRole('button', { name: '로그인' }).click();
    // 초기 비밀번호라 변경 화면이 먼저 나온다
    await page.getByLabel('현재 비밀번호').waitFor();
    await shot('02_password_forced');
    const next = generatePassword();
    await page.getByLabel('현재 비밀번호').fill(initial);
    await page.getByLabel('새 비밀번호 (12~128자)').fill(next);
    await page.getByLabel('새 비밀번호 확인').fill(next);
    await page.getByRole('button', { name: '변경' }).click();
    await page.locator('.shell').waitFor();

    // 더미 랭킹 (npm run seed, seed:review). 같은 종류가 여럿이면 최신 것
    const { items } = await get(`/rankings?offset=0&size=100&name=${encodeURIComponent('더미')}`);
    const latest = (kind) => items.filter((r) => r.rankingCode.startsWith(`dummy-${kind}-`)).sort((a, b) => b.rankingId - a.rankingId)[0];
    const weekly = latest('weekly');
    const review = latest('review');
    if (!weekly || !review)
        throw new Error('더미 랭킹이 없습니다. npm run seed와 npm run seed:review를 먼저 실행합니다.');

    await open('/rankings');
    await shot('03_rankings_list');
    await open(`/rankings/${weekly.rankingId}`);
    await shot('04_ranking_detail');
    await open('/rankings/new');
    await shot('05_ranking_new');

    // 검수·전달: 더미 검수 랭킹의 REVIEW 시즌, DELIVERING 시즌을 각각 연다
    await open('/review');
    await shot('06_review_list');
    // 패널은 열린 뒤에 목록을 읽어 networkidle을 기다려도 늦는다. 패널마다 마지막에 나오는 제목을 기다린다
    for (const [status, name, ready] of [['REVIEW', '07_review_season', '검수 대상'], ['DELIVERING', '08_review_delivering', '강제 종료']]) {
        // hasText는 대소문자를 가리지 않아 코드의 "review"에도 걸린다. 상태 칸을 정확히 맞춘다
        const row = page.locator('tr', { hasText: review.rankingCode }).filter({ has: page.locator('td', { hasText: new RegExp(`^${status}$`) }) }).first();
        await row.getByRole('button', { name: /열기|보는 중/ }).click();
        await page.locator('.panel h3', { hasText: ready }).waitFor();
        await shot(name);
    }

    await open(`/exclusions/${review.rankingId}`);
    await shot('09_exclusions');

    await open('/accounts');
    await shot('10_accounts');
    // 초기 비밀번호 표시: dummy-gm을 만들거나 초기화한 뒤 값을 가리고 찍는다
    const accounts = (await get('/accounts?offset=0&size=100')).items;
    const dummy = accounts.find((a) => a.loginId === DUMMY_ACCOUNT);
    if (dummy) {
        await page.locator('tr', { hasText: DUMMY_ACCOUNT }).getByRole('button', { name: '비밀번호 초기화' }).click();
    } else {
        await page.getByLabel('아이디').fill(DUMMY_ACCOUNT);
        await page.getByLabel('이름').first().fill('더미 GM');
        await page.getByRole('button', { name: '만들기' }).click();
    }
    await page.locator('code').waitFor();
    await page.locator('code').evaluate((el) => { el.textContent = '••••••••••••••••'; });
    await shot('11_account_initial_password');

    // 감사 로그: 이번 실행의 기록만 거르고 첫 행의 변경 전·후를 펼친다
    await open(`/audit?accountId=${(await get('/auth/me')).accountId}`);
    await page.getByRole('button', { name: '내용' }).first().click();
    await shot('12_audit');

    await page.getByRole('button', { name: '로그아웃' }).click();
} catch (err) {
    console.error(err.message);
    process.exitCode = 1;
} finally {
    await browser.close();
    // 이번 실행의 비밀번호를 버린다: 다시 초기화해 아무도 모르는 값으로 둔다
    await resetShotAccount();
}
