/**
 * 관리 API 호출 (01_DESIGN 10.4). 세션은 httpOnly 쿠키라 화면 코드는 토큰을 다루지 않는다.
 * 성공은 { result: 0, data }, 실패는 { result, message }이고, 실패는 ApiError로 던진다.
 *
 * 생성: 2026.12.01 trisakion
 */

/** 세션 없음·만료 (로그인 화면으로) */
export const UNAUTHORIZED = 2002;

/** 역할 (codes.AdminRole) */
export const Role = { VIEWER: 1, OPERATOR: 2, ADMIN: 3 } as const;
export const ROLE_NAMES: Record<number, string> = { 1: 'viewer', 2: 'operator', 3: 'admin' };

/** 내 계정 (/auth/me, 로그인, 비밀번호 변경 응답) */
export interface Me {
    accountId: number;
    loginId: string;
    name: string;
    role: number;
    mustChangePassword: boolean;
}

/** 관리 API 실패 응답 */
export class ApiError extends Error {
    constructor(readonly result: number, message: string, readonly status: number) {
        super(message);
    }
}

/**
 * 실패 메시지. 관리 API 메시지는 이미 사용자용 문구다.
 * @param err 잡은 오류
 * @returns 표시할 문구
 */
export function errorText(err: unknown): string {
    return err instanceof ApiError ? `${err.message} (${err.result})` : '서버에 연결할 수 없습니다.';
}

/**
 * 관리 API를 부른다.
 * @param method HTTP 메서드
 * @param path /admin/v1 뒤 경로
 * @param body JSON 바디
 * @returns 응답의 data
 */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`/admin/v1${path}`, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: { result?: number; message?: string; data?: T };
    try {
        json = await res.json();
    } catch {
        // 앞단 프록시 오류 페이지 등 JSON이 아닌 응답
        throw new ApiError(-1, `서버 응답을 읽을 수 없습니다. (HTTP ${res.status})`, res.status);
    }
    if (json.result !== 0)
        throw new ApiError(json.result ?? -1, json.message ?? `HTTP ${res.status}`, res.status);
    return json.data as T;
}
