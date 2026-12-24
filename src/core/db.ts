import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { ApiResult } from './codes.js';
import { config, dbCredential, type DbAccount, type DbTarget } from './config.js';
import { BusinessException, ERROR_MAP, type ErrorCode } from './errors.js';
import { logger } from './logger.js';

const ER_SP_DOES_NOT_EXIST = 1305;

/** 풀·전용 커넥션 → 대상 DB. 연결 상태 로그를 DB별로 남기려고 createPool·withLock이 등록한다 */
const targetOf = new WeakMap<object, DbTarget>();
/** 연결 실패 경고를 남기고 아직 회복을 못 본 DB */
const unreachable = new Set<DbTarget>();
/** 호출 제한 시간을 둔 풀 → 제한 시간(ms). API 풀만 등록한다 */
const queryTimeoutOf = new WeakMap<Pool, number>();
const QUERY_TIMEOUT = 'PROTOCOL_SEQUENCE_TIMEOUT';
/** 풀 대기열 상한 = 커넥션 수 × 이 값. 넘는 요청은 기다리지 않고 바로 실패한다 */
const QUEUE_PER_CONNECTION = 20;

/**
 * DB 호출 결과로 연결 상태를 갱신하고, 상태가 바뀔 때만 한 줄 남긴다 — Redis의 unavailable/ready와 같은 방식이다.
 * 요청마다 남는 ERROR 줄과 별개로, 언제 끊겼고 언제 돌아왔는지를 한 쌍의 로그로 보이게 한다.
 * 회복은 이벤트가 아니라 다음 호출의 성공으로 안다. 호출이 없으면 회복 로그도 그만큼 늦다.
 * @param db 호출에 쓴 풀 또는 전용 커넥션 (등록되지 않은 것은 무시)
 * @param err 실패 오류. 성공이면 생략
 */
function noteDbState(db: object, err?: unknown): void {
    const target = targetOf.get(db);
    if (!target)
        return;
    const name = target === 'MAIN' ? 'main' : 'log';
    if (err === undefined) {
        if (unreachable.delete(target))
            logger.info(`${name} db recovered`);
        return;
    }
    // fatal: mysql2가 연결 자체의 오류(거부·끊김·시간 초과·인증)에 붙인다. SQL 오류는 연결이 살아 있으므로 제외한다.
    // 호출 제한 시간 초과는 fatal이 아니지만 연결은 됐는데 응답이 없는 상태라 같이 본다.
    const e = err as { fatal?: boolean; code?: string };
    if ((e.fatal || e.code === QUERY_TIMEOUT) && !unreachable.has(target)) {
        unreachable.add(target);
        logger.warn(`${name} db unreachable — calls fail with 50001 until it recovers`, err);
    }
}

/**
 * MySQL 커넥션 풀을 만든다.
 * 모든 커넥션의 세션 time_zone을 '+00:00'으로 고정한다. SP는 세션과 무관한 UTC_TIMESTAMP(3)으로 시각을 만들지만,
 * 풀에서 직접 쓰는 NOW()·FROM_UNIXTIME 같은 세션 의존 함수와 timezone 'Z'의 DATETIME 해석이 같은 UTC를 보게
 * 한 겹 더 맞춘다 — 서버·OS 시간대가 무엇이든 결과가 같다(01_DESIGN 4.1, D-66).
 * @param account 접속 계정. API·워커는 APP, migrate·upgrade는 MIGRATE
 * 대기열에 상한을 둔다. DB가 응답하지 않을 때 무제한 대기열은 메모리를 계속 키우고, 회복 뒤에는 이미 2005를 받은
 * 요청들을 먼저 처리하느라 새 요청까지 늦춘다. 상한을 넘으면 바로 실패(50001)해 게임 서버가 재시도하게 한다.
 * @param target 대상 DB. 로그 DB는 메인과 다른 풀로 둔다 — 로그 기록이 메인 커넥션을 차지하거나 메인 트랜잭션에 묶이지 않게 한다(개발 컨벤션 7장)
 * @param queryTimeoutMs callSp 호출 하나의 제한 시간(ms, 0: 없음). API만 쓴다 (config.dbQueryTimeoutMs)
 * @returns 커넥션 풀
 * @author trisakion
 * @modified 2026-10-01 trisakion 접속 계정 인자 추가
 * @modified 2026-10-02 trisakion 대상 DB 인자 추가 (D-48)
 * @modified 2026-10-10 trisakion 시간대 원칙 주석 갱신 (D-66)
 * @modified 2026-10-14 trisakion 연결 상태 로그용 대상 DB 등록
 * @modified 2026-10-16 trisakion 대기열 상한, 호출 제한 시간 인자 추가
 * @modified 2026-12-24 trisakion 항상 TLS로 접속 (mysql2 3.27부터 비TLS caching_sha2_password 전체 인증의 공개키 조회 차단)
 */
export function createPool(account: DbAccount, target: DbTarget = 'MAIN', queryTimeoutMs = 0): Pool {
    const db = target === 'MAIN' ? config.db : config.logDb;
    const pool = mysql.createPool({
        host: db.host,
        port: db.port,
        ...dbCredential(account, target),
        database: db.database,
        connectionLimit: db.poolSize,
        queueLimit: db.poolSize * QUEUE_PER_CONNECTION,
        charset: 'UTF8MB4_0900_AI_CI',
        timezone: 'Z',
        // score_max는 2^53 이하(01_DESIGN 2.4)라 number로 정확히 표현된다. 그 이상만 문자열로 받는다.
        supportBigNumbers: true,
        // 항상 TLS. 비TLS에서 caching_sha2_password 전체 인증(서버 재기동 뒤 첫 접속)은 공개키 조회가 필요한데 mysql2 3.27부터 막혀 있다.
        // CA를 주면 체인을 검증한다(호스트명은 보지 않음). CA 없이는 루프백 호스트만 허용되고(config) 암호화만 한다.
        ssl: db.sslCa ? { ca: readFileSync(db.sslCa) } : { rejectUnauthorized: false },
    });
    // 'connection' 이벤트는 새 커넥션의 첫 쿼리보다 먼저 큐에 들어가므로 이후 모든 쿼리에 적용된다.
    // 이벤트 인자는 실제로 콜백형 커넥션이라 타입이 맞는 내부 풀(pool.pool)에 건다.
    pool.pool.on('connection', (conn) => {
        conn.query("SET time_zone = '+00:00'", (err: Error | null) => {
            if (err)
                conn.destroy();
        });
    });
    targetOf.set(pool, target);
    if (queryTimeoutMs > 0)
        queryTimeoutOf.set(pool, queryTimeoutMs);
    return pool;
}

/**
 * 제한 시간을 두고 풀에서 쿼리 하나를 실행한다. pool.query는 시간 초과 뒤에도 응답 없는 명령이 남은 커넥션을
 * 풀에 돌려줘 다음 쿼리가 그 뒤에 막히므로, 커넥션을 직접 받아 시간 초과·연결 오류면 버린다.
 * 버려도 이미 DB에 닿은 SP는 취소되지 않는다(2005와 같다 — 같은 requestId 재시도로 맞춘다).
 * @param pool 커넥션 풀
 * @param sql 실행할 SQL
 * @param params 바인딩 값
 * @param timeout 제한 시간(ms)
 * @returns 결과셋
 */
async function queryWithTimeout(pool: Pool, sql: string, params: unknown[], timeout: number): Promise<RowDataPacket[][]> {
    const conn = await pool.getConnection();
    try {
        const [sets] = await conn.query<RowDataPacket[][]>({ sql, timeout }, params);
        conn.release();
        return sets;
    } catch (err) {
        const e = err as { fatal?: boolean; code?: string };
        if (e.fatal || e.code === QUERY_TIMEOUT)
            conn.destroy();
        else
            conn.release();
        throw err;
    }
}

/**
 * SP 호출 결과. 개발 컨벤션 4.4 — 첫 결과셋은 RESULT 단일 행, 성공 시 두 번째 결과셋이 데이터.
 * @author trisakion
 */
export interface SpResult {
    /** RESULT 코드 (0: 성공) */
    result: number;
    /** 두 번째 결과셋 (실패 또는 데이터 없는 SP는 빈 배열) */
    rows: RowDataPacket[];
}

/**
 * SP를 호출한다. 값은 항상 파라미터 바인딩으로 전달한다(개발 컨벤션 14.2).
 * RESULT=50001(SP 내부 시스템 오류)은 값으로 돌려주지 않고 여기서 예외로 던진다 — 호출부가
 * 비즈니스 코드만 분기하면 되도록 한 곳에서 처리한다(개발 컨벤션 9).
 * @param db 풀 또는 전용 커넥션
 * @param name SP 이름 (SP_ 접두 대문자만 허용 — 식별자는 바인딩이 안 되므로 형식으로 제한)
 * @param params IN 파라미터
 * SP가 없으면(미적용 DB) migrate 안내로 바꿔 던진다 — 기동 시 처음 부르는 SP에서 원인이 바로 보이게 한다.
 * @returns RESULT 코드와 데이터 행
 * @author trisakion
 * @modified 2026-10-01 trisakion SP 없음(1305)을 migrate 안내 오류로 변환
 * @modified 2026-10-06 trisakion RESULT=50001을 BusinessException(DATABASE_ERROR)으로 던짐
 * @modified 2026-10-07 trisakion 데이터 결과셋 자리에 온 50001(RESULT 0 이후 SELECT 실패)도 DB 오류로 던짐
 * @modified 2026-10-14 trisakion 연결 실패 등 호출 자체의 오류도 DATABASE_ERROR로 던짐
 * @modified 2026-10-14 trisakion 연결 끊김·회복을 상태가 바뀔 때만 로그로 남김
 * @modified 2026-10-16 trisakion 제한 시간을 둔 풀(API)은 시간 초과 시 커넥션을 버림
 */
export async function callSp(db: Pool | PoolConnection, name: string, params: unknown[]): Promise<SpResult> {
    if (!/^SP_[A-Z0-9_]+$/.test(name))
        throw new Error(`잘못된 SP 이름: ${name}`);
    const sql = `CALL ${name}(${params.map(() => '?').join(', ')})`;
    const timeout = queryTimeoutOf.get(db as Pool);
    let sets: RowDataPacket[][];
    try {
        sets = timeout ? await queryWithTimeout(db as Pool, sql, params, timeout) : (await db.query<RowDataPacket[][]>(sql, params))[0];
        noteDbState(db);
    } catch (err) {
        noteDbState(db, err);
        const e = err as { errno?: number; code?: string; sqlState?: string; message?: string };
        if (e.errno === ER_SP_DOES_NOT_EXIST)
            throw new Error(`${name}이(가) DB에 없습니다. npm run migrate가 필요합니다.`, { cause: err });
        // 연결 거부·끊김, 호출 제한 시간 초과, 풀 대기열 초과, 풀 종료 등 SP 밖의 DB 오류. SP 안의 오류(50001)와 같은 코드로 내야 게임 서버가 한 가지 기준으로 재시도한다.
        throw new BusinessException(ApiResult.DATABASE_ERROR, `${name}: DB 호출 실패 ${e.code ?? ''} ${e.message ?? ''}`, {
            sqlState: e.sqlState,
            errorNo: e.errno,
        });
    }
    const head = sets[0]?.[0];
    if (!head || typeof head.RESULT !== 'number')
        throw new Error(`${name}: RESULT 결과셋이 없습니다.`);
    const rows = Array.isArray(sets[1]) ? sets[1] : [];
    // RESULT 0을 보낸 뒤 데이터 SELECT가 실패하면 핸들러의 50001이 두 번째 결과셋으로 온다. 데이터 결과셋에는
    // RESULT 컬럼이 없으므로(개발 컨벤션 4.4) 이것도 DB 오류로 본다 — 오류 행을 데이터로 돌려주면 조용히 틀린다.
    const failed = head.RESULT === ApiResult.DATABASE_ERROR ? head : rows[0]?.RESULT === ApiResult.DATABASE_ERROR ? rows[0] : undefined;
    if (failed)
        throw new BusinessException(ApiResult.DATABASE_ERROR, `${name}: DB 오류 ${failed.ERROR_NO} (${failed.SQL_STATE}) ${failed.ERROR_MESSAGE}`, {
            sqlState: failed.SQL_STATE,
            errorNo: failed.ERROR_NO,
        });
    return { result: head.RESULT, rows };
}

/**
 * SP 실패 RESULT를 응답 코드(BusinessException)로 던진다. ERROR_MAP에 없는 코드는 SP와 앱이 어긋난 것이라 앱 오류(5000)로 던진다.
 * 감사 로그를 먼저 남겨야 하는 관리 API는 callSp 결과를 받아 로그를 쓴 뒤 이것을 부른다.
 * @param name SP 이름 (오류 메시지용)
 * @param result SP RESULT
 * @returns 없음 (실패면 예외)
 * @author trisakion
 */
export function throwIfSpFailed(name: string, result: number): void {
    if (result === 0)
        return;
    if (!(result in ERROR_MAP))
        throw new Error(`${name}: unmapped result ${result}`);
    throw new BusinessException(result as ErrorCode);
}

/**
 * SP를 부르고 실패 RESULT를 응답 코드(BusinessException)로 던진다. 결과·보상 API와 관리 API가 함께 쓴다.
 * @param db 풀 또는 전용 커넥션
 * @param name SP 이름
 * @param params IN 파라미터
 * @returns 데이터 행
 * @author trisakion
 * @modified 2026-10-23 trisakion 실패 변환을 throwIfSpFailed로 분리
 */
export async function callSpRows(db: Pool | PoolConnection, name: string, params: unknown[]): Promise<RowDataPacket[]> {
    const { result, rows } = await callSp(db, name, params);
    throwIfSpFailed(name, result);
    return rows;
}

/**
 * 다른 세션이 락을 보유하고 있어 얻지 못했을 때 던진다. 배치는 이 예외로 "이번 차례 건너뜀"을 구분한다.
 * @author trisakion
 */
export class LockNotAcquiredError extends Error {
    /**
     * @param lockName 락 이름
     */
    constructor(readonly lockName: string) {
        super(`락(${lockName})을 얻지 못했습니다. 다른 프로세스가 보유 중입니다.`);
    }
}

/**
 * 이름 있는 락(GET_LOCK)을 잡고 작업을 실행한다. 락 획득 → 작업 → RELEASE_LOCK → 커넥션 반납을 보장한다.
 * GET_LOCK은 커넥션 세션에 묶이므로 풀에서 전용 커넥션을 받아 작업이 끝날 때까지 반납하지 않는다.
 * SP가 아니라 GET_LOCK을 직접 호출한다 — 러너가 SP 생성 전에도 써야 하기 때문이다.
 * @param pool 커넥션 풀
 * @param lockName 락 이름
 * @param timeoutSec 획득 대기 시간 (0: 즉시 포기)
 * @param work 락을 보유한 동안 실행할 작업. 전용 커넥션을 받는다
 * @returns 작업 결과
 * @author trisakion
 * @modified 2026-10-14 trisakion 연결 실패를 연결 상태 로그에 반영
 */
export async function withLock<T>(pool: Pool, lockName: string, timeoutSec: number, work: (conn: PoolConnection) => Promise<T>): Promise<T> {
    let conn: PoolConnection;
    try {
        conn = await pool.getConnection();
    } catch (err) {
        // 워커는 SP 전에 여기서 연결을 얻으므로 연결 실패가 callSp가 아니라 여기서 난다.
        noteDbState(pool, err);
        throw err;
    }
    const target = targetOf.get(pool);
    if (target)
        targetOf.set(conn, target);
    let healthy = true;
    try {
        const [[row]] = await conn.query<RowDataPacket[]>('SELECT GET_LOCK(?, ?) AS acquired', [lockName, timeoutSec]);
        if (row.acquired !== 1)
            throw new LockNotAcquiredError(lockName);
        try {
            return await work(conn);
        } finally {
            try {
                await conn.query('SELECT RELEASE_LOCK(?)', [lockName]);
            } catch (err) {
                // 해제 여부를 알 수 없는 커넥션을 풀에 돌려주면, 같은 커넥션에서 GET_LOCK이 재진입으로 성공해
                // 상호 배제가 깨진다. 세션을 끊어 서버가 락을 확실히 풀게 한다.
                healthy = false;
                logger.error(`RELEASE_LOCK(${lockName}) failed, destroying connection`, err);
            }
        }
    } finally {
        if (healthy)
            conn.release();
        else
            conn.destroy();
    }
}

/**
 * 이 커넥션이 락을 아직 보유하고 있는지 확인한다. 장시간 작업이 청크 사이에 호출한다.
 * 커넥션이 끊겼다 재연결되었거나 KILL 등으로 세션이 바뀌면 락을 잃은 상태이므로 작업을 중단시킨다.
 * @param conn withLock이 넘겨준 전용 커넥션
 * @param lockName 락 이름
 * @returns 완료 Promise (보유하지 않으면 예외)
 * @author trisakion
 */
export async function assertLockHeld(conn: PoolConnection, lockName: string): Promise<void> {
    const [[row]] = await conn.query<RowDataPacket[]>('SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS held', [lockName]);
    if (row.held !== 1)
        throw new Error(`락(${lockName})을 보유하고 있지 않습니다. 작업을 중단합니다.`);
}
