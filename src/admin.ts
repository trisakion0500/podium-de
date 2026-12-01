import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import { registerAccountRoutes } from './admin/accounts.js';
import { createAuditWriter, registerAuditRoutes } from './admin/audit.js';
import { registerAuthRoutes } from './admin/auth.js';
import { registerExclusionRoutes } from './admin/exclusions.js';
import { registerRankingRoutes } from './admin/rankings.js';
import { registerReviewRoutes } from './admin/review.js';
import { originGuard, SESSION_COOKIE } from './admin/session.js';
import { bootstrap } from './core/bootstrap.js';
import { ApiResult, ProcessType } from './core/codes.js';
import { config } from './core/config.js';
import { createPool } from './core/db.js';
import { BusinessException } from './core/errors.js';
import { logger } from './core/logger.js';
import { closeRedis, createRedis } from './core/redis.js';
import { buildServer } from './core/server.js';

// 관리 API (01_DESIGN 10.4, D-74). S2S API와 다른 프로세스·포트로 띄워, 관리 트래픽과 장애가 제출 경로에 닿지 않게 한다.
const { pool, onShutdown } = await bootstrap('admin', ProcessType.ADMIN, config.dbQueryTimeoutMs);
// 감사 로그는 로그 DB 전용 풀로 쓴다 — 메인 커넥션을 차지하거나 메인 트랜잭션에 묶이지 않게 한다 (개발 컨벤션 7장).
const logPool = createPool('APP', 'LOG', config.dbQueryTimeoutMs);
const audit = createAuditWriter(logPool);
// 제재 등록·해제가 제외 집합과 순위표를 바로 맞춘다(D-75). 접속을 기다리지 않는다 — 끊겨 있으면 리컨실러가 1분 안에 맞춘다.
const redis = createRedis();

const app = await buildServer({
    title: 'Podium DE Admin API',
    securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE } },
    trustProxy: config.admin.trustProxy,
});
app.decorateRequest('admin', null);
app.addHook('onRequest', originGuard);
registerAuthRoutes(app, { pool, audit });
registerAccountRoutes(app, { pool, audit });
registerAuditRoutes(app, { pool, logPool });
registerRankingRoutes(app, { pool, audit });
registerExclusionRoutes(app, { pool, audit, redis });
registerReviewRoutes(app, { pool, audit });

// 운영 웹(D-85). `npm run build`가 dist/web에 만든다. tsc만 돌린 개발 환경처럼 없으면 API만 연다.
const webRoot = join(import.meta.dirname, 'web');
if (existsSync(webRoot)) {
    // wildcard: false — 기동할 때 있는 파일만 경로로 등록한다. 나머지 경로는 아래에서 index.html(화면 내 경로)로 돌린다.
    // 화면 응답(정적 파일과 아래 index.html 폴백 모두)에 붙이는 보안 헤더. 번들이 인라인 스크립트·외부 출처를 쓰지 않으므로 'self'만 허용한다.
    // frame-ancestors·X-Frame-Options: 다른 사이트가 로그인 화면을 iframe으로 덮는 클릭재킹을 막는다.
    await app.register(fastifyStatic, {
        root: webRoot,
        wildcard: false,
        setHeaders: (reply) => {
            reply.header('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
            reply.header('X-Frame-Options', 'DENY');
            reply.header('X-Content-Type-Options', 'nosniff');
        },
    });
    app.get('/*', { schema: { hide: true } }, async (req, reply) => {
        // API·문서 경로의 없는 주소는 화면이 아니라 2004 JSON이다.
        if (req.url.startsWith('/admin/') || req.url.startsWith('/docs'))
            throw new BusinessException(ApiResult.NOT_FOUND);
        return reply.sendFile('index.html');
    });
} else {
    logger.info(`admin web not built (${webRoot}), serving API only`);
}

// 새 요청 수신을 멈추고 진행 중 요청이 끝날 때까지 기다린 뒤, 남은 감사 로그를 적재하고 Redis와 로그 DB 풀을 닫는다.
const shutdown = onShutdown(async () => {
    await app.close();
    await audit.drain();
    await closeRedis(redis);
    await logPool.end();
});

try {
    await app.listen({ port: config.admin.port, host: config.admin.host });
} catch (err) {
    // 포트 충돌 등. 하트비트를 지우고 끝내야 migrate가 이 인스턴스를 살아 있는 것으로 보지 않는다.
    logger.error('admin startup failed', err);
    await shutdown('startup failed');
    process.exit(1);
}
logger.info(`admin listening on ${config.admin.host} port ${config.admin.port}${config.admin.origins.length ? '' : ' (ADMIN_ORIGINS empty: browser writes are rejected)'}`);
process.send?.('ready');
