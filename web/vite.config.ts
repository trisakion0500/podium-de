/**
 * 운영 웹 빌드 설정 (D-85)
 *
 * `npm run build`가 dist/web에 빌드하고, 관리 API(start:admin)가 그 파일을 같은 출처로 제공한다.
 * `npm run dev:web` 개발 서버는 /admin/v1을 로컬 관리 API로 넘긴다. 이때 관리 API의 ADMIN_ORIGINS에 http://localhost:5173을 넣는다.
 *
 * 생성: 2026.12.01 trisakion
 * 수정: 2026.12.01 trisakion 개발 서버 포트(WEB_DEV_PORT)·관리 API 포트(ADMIN_PORT)를 루트 .env에서 읽음, strictPort
 */
import { join } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    // Vite 설정은 루트 .env를 process.env에 넣지 않는다. 관리 API와 같은 .env에서 읽는다.
    // 접두어로 거른다 — DB 비밀번호 같은 다른 값은 가져오지 않는다. 기본값은 .env.example과 같다.
    const env = loadEnv(mode, join(import.meta.dirname, '..'), ['ADMIN_', 'WEB_']);
    return {
        plugins: [react()],
        build: { outDir: '../dist/web', emptyOutDir: true },
        server: {
            port: Number(env.WEB_DEV_PORT || 5173),
            // ADMIN_ORIGINS의 주소와 같아야 하므로, 포트가 쓰이고 있으면 다른 포트로 옮기지 않고 실패한다.
            strictPort: true,
            proxy: { '/admin/v1': `http://localhost:${env.ADMIN_PORT || 3200}` },
        },
    };
});
