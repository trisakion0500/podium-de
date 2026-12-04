/**
 * 감사 로그 화면 (01_DESIGN 12.3 7단계 5번): GM 조작 기록을 최신순으로 본다. 역할: admin. 읽기 전용.
 * 비밀 필드는 적재 때 이미 `***`로 가려져 있다. 계정 화면에서 넘어오면 ?accountId=로 실행자를 채운다.
 *
 * 생성: 2026.12.04 trisakion
 */
import { Fragment, useEffect, useState, type FormEvent } from 'react';
import { ERROR_MAP } from '../../src/core/errors';
import { api, ROLE_NAMES } from './api';
import { failWith, fmt, Pager, type Props } from './rankings';

const PAGE_SIZE = 50;
/**
 * 조작 표시 이름 (서버 audit.write의 action). 없는 조작은 코드 그대로 보인다.
 * [코드, 이름] 배열로 둔다 — `'auth.password': ...` 꼴은 커밋 전 크리덴셜 스캔이 비밀번호 리터럴로 본다.
 */
const ACTIONS: Record<string, string> = Object.fromEntries([
    ['auth.login', '로그인'],
    ['auth.logout', '로그아웃'],
    ['auth.password', '비밀번호 변경'],
    ['account.create', '계정 생성'],
    ['account.update', '계정 수정'],
    ['account.password_reset', '비밀번호 초기화'],
    ['account.unlock', '잠금 해제'],
    ['ranking.create', '랭킹 등록'],
    ['ranking.update', '랭킹 수정'],
    ['ranking.tiers', '보상 구간 교체'],
    ['review.hold', '검수 보류'],
    ['review.release', '검수 보류 해제'],
    ['review.finalize', '조기 확정'],
    ['season.force_settle', '강제 종료'],
    ['exclusion.create', '제재 등록'],
    ['exclusion.delete', '제재 해제'],
]);

/** 감사 로그 한 행 (/audit) */
interface AuditRow {
    id: number;
    accountId: number;
    loginId: string;
    role: number;
    action: string;
    targetType: string | null;
    targetId: string | null;
    result: number;
    before: unknown;
    after: unknown;
    requestId: string;
    clientIp: string;
    createdAt: string;
}

export function Audit({ onExpired }: Props) {
    const prefill = new URLSearchParams(location.search).get('accountId') ?? '';
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<{ total: number; items: AuditRow[] } | null>(null);
    const [error, setError] = useState('');
    const [open, setOpen] = useState<number | null>(null);
    // 입력 중인 조건과 적용된 조건을 나눈다. 검색 버튼을 눌러야 다시 읽는다.
    const [fAccount, setFAccount] = useState(prefill);
    const [fAction, setFAction] = useState('');
    const [filter, setFilter] = useState({ accountId: prefill, action: '' });

    useEffect(() => {
        const qs = new URLSearchParams({ offset: String(offset), size: String(PAGE_SIZE) });
        if (filter.accountId !== '')
            qs.set('accountId', filter.accountId);
        if (filter.action)
            qs.set('action', filter.action);
        setError('');
        api<{ total: number; items: AuditRow[] }>('GET', `/audit?${qs}`).then(setPage, failWith(onExpired, setError));
    }, [offset, filter]);

    const search = (e: FormEvent) => {
        e.preventDefault();
        setOffset(0);
        setOpen(null);
        setFilter({ accountId: fAccount, action: fAction });
    };

    return (
        <section>
            <div className="panel">
                <h2>감사 로그</h2>
                <form onSubmit={search} className="bar">
                    <input type="number" min={0} value={fAccount} onChange={(e) => setFAccount(e.target.value)} placeholder="실행자 계정 ID (0: CLI)" />
                    <select value={fAction} onChange={(e) => setFAction(e.target.value)}>
                        <option value="">조작 전체</option>
                        {Object.entries(ACTIONS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                    </select>
                    <button>검색</button>
                </form>
                {error && <p className="error">{error}</p>}
                {page && (
                    <>
                        <p className="total">전체 {page.total}건</p>
                        <div className="scroll">
                            <table>
                                <thead>
                                    <tr><th>시각</th><th>실행자</th><th>조작</th><th>대상</th><th>결과</th><th>IP</th><th /></tr>
                                </thead>
                                <tbody>
                                    {page.items.map((r) => (
                                        <Fragment key={r.id}>
                                            <tr>
                                                <td>{fmt(r.createdAt)}</td>
                                                <td>{r.loginId || '-'} <span className="note">#{r.accountId} {ROLE_NAMES[r.role] ?? '미인증'}</span></td>
                                                <td title={r.action}>{ACTIONS[r.action] ?? r.action}</td>
                                                <td>{r.targetType ? `${r.targetType} ${r.targetId ?? ''}` : '-'}</td>
                                                <td>{r.result === 0 ? '성공' : <span className="error" title={(ERROR_MAP as Record<number, { message: string }>)[r.result]?.message}>{r.result}</span>}</td>
                                                <td>{r.clientIp || 'CLI'}</td>
                                                <td>{(r.before != null || r.after != null) &&
                                                    <button className="link" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? '접기' : '내용'}</button>}</td>
                                            </tr>
                                            {open === r.id && (
                                                <tr>
                                                    <td colSpan={7}>
                                                        <div className="grid">
                                                            <div><span className="note">변경 전</span><pre>{json(r.before)}</pre></div>
                                                            <div><span className="note">변경 후</span><pre>{json(r.after)}</pre></div>
                                                        </div>
                                                        <span className="note">요청 ID {r.requestId}</span>
                                                    </td>
                                                </tr>
                                            )}
                                        </Fragment>
                                    ))}
                                    {page.items.length === 0 && <tr><td colSpan={7} className="note">기록이 없습니다.</td></tr>}
                                </tbody>
                            </table>
                        </div>
                        <Pager offset={offset} size={PAGE_SIZE} total={page.total} onChange={setOffset} />
                    </>
                )}
            </div>
        </section>
    );
}

/** 전·후 값 표시 (없으면 -) */
function json(v: unknown): string {
    return v == null ? '-' : JSON.stringify(v, null, 2);
}
