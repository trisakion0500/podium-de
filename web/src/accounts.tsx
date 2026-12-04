/**
 * 계정 화면 (01_DESIGN 12.3 7단계 5번): GM 계정 목록·생성·수정·비밀번호 초기화·잠금 해제. 역할: admin.
 * 규칙은 관리 API가 판단한다(D-74). 초기 비밀번호는 응답에서 한 번만 보이므로 이 화면에서도 한 번만 보여 준다.
 *
 * 생성: 2026.12.04 trisakion
 */
import { useEffect, useState, type FormEvent } from 'react';
import { api, Role, ROLE_NAMES } from './api';
import { failWith, fmt, Link, Pager, type Props } from './rankings';

const PAGE_SIZE = 20;
const STATUS_NAMES: Record<number, string> = { 1: '활성', 2: '사용중지' };

/** 계정 한 행 (/accounts) */
interface Account {
    accountId: number;
    loginId: string;
    name: string;
    role: number;
    status: number;
    mustChangePassword: boolean;
    locked: boolean;
    passwordChangedAt: string;
    createdAt: string;
}

export function Accounts({ me, go, onExpired }: Props) {
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<{ total: number; items: Account[] } | null>(null);
    const [version, setVersion] = useState(0);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    // 생성·초기화 응답의 초기 비밀번호. 다른 조작을 하면 지운다.
    const [issued, setIssued] = useState<{ loginId: string; password: string } | null>(null);
    const [busy, setBusy] = useState(false);
    // 생성 칸
    const [loginId, setLoginId] = useState('');
    const [name, setName] = useState('');
    const [role, setRole] = useState(String(Role.VIEWER));
    // 수정 칸 (목록에서 고른 계정)
    const [edit, setEdit] = useState<Account | null>(null);

    useEffect(() => {
        api<{ total: number; items: Account[] }>('GET', `/accounts?offset=${offset}&size=${PAGE_SIZE}`).then(setPage, failWith(onExpired, setError));
    }, [offset, version]);

    /** 조작 하나를 보내고 목록을 다시 읽는다 */
    const act = async <T,>(work: () => Promise<T>, done: string): Promise<T | undefined> => {
        setError('');
        setNotice('');
        setIssued(null);
        setBusy(true);
        try {
            const r = await work();
            setNotice(done);
            setVersion((v) => v + 1);
            return r;
        } catch (err) {
            failWith(onExpired, setError)(err);
            return undefined;
        } finally {
            setBusy(false);
        }
    };

    const create = async (e: FormEvent) => {
        e.preventDefault();
        const r = await act(() => api<Account & { initialPassword: string }>('POST', '/accounts', { loginId: loginId.trim(), name: name.trim(), role: Number(role) }), '만들었습니다.');
        if (r) {
            setIssued({ loginId: r.loginId, password: r.initialPassword });
            setLoginId('');
            setName('');
        }
    };

    const save = async (e: FormEvent) => {
        e.preventDefault();
        if (!edit)
            return;
        const before = page?.items.find((a) => a.accountId === edit.accountId);
        // 바뀐 필드만 보낸다. 감사 로그 전·후 값도 그만큼만 달라진다.
        const body: Record<string, unknown> = {};
        if (edit.name.trim() !== before?.name)
            body.name = edit.name.trim();
        if (edit.role !== before?.role)
            body.role = edit.role;
        if (edit.status !== before?.status)
            body.status = edit.status;
        if (Object.keys(body).length === 0)
            return setEdit(null);
        if (body.status === 2 && !confirm(`${edit.loginId}를 사용중지합니다. 열린 세션이 모두 끝납니다. 계속할까요?`))
            return;
        if (await act(() => api('PATCH', `/accounts/${edit.accountId}`, body), '수정했습니다.') !== undefined)
            setEdit(null);
    };

    const reset = async (a: Account) => {
        if (!confirm(`${a.loginId}의 비밀번호를 초기화합니다. 열린 세션이 모두 끝나고 잠금도 풀립니다. 계속할까요?`))
            return;
        const r = await act(() => api<{ initialPassword: string }>('POST', `/accounts/${a.accountId}/password-reset`), '초기화했습니다.');
        if (r)
            setIssued({ loginId: a.loginId, password: r.initialPassword });
    };

    const unlock = (a: Account) => act(() => api('POST', `/accounts/${a.accountId}/unlock`), `${a.loginId} 잠금을 풀었습니다.`);

    const self = edit?.accountId === me.accountId;

    return (
        <section>
            <div className="panel">
                <h2>계정 만들기</h2>
                <form onSubmit={create}>
                    <div className="grid">
                        <label>아이디 (영문·숫자·._- 3~64자)<input value={loginId} onChange={(e) => setLoginId(e.target.value)} pattern="[A-Za-z0-9._\-]{3,64}" required maxLength={64} autoComplete="off" /></label>
                        <label>이름<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={64} /></label>
                        <label>역할
                            <select value={role} onChange={(e) => setRole(e.target.value)}>
                                {Object.entries(ROLE_NAMES).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                            </select>
                        </label>
                    </div>
                    <div className="bar"><button disabled={busy || name.trim() === ''}>만들기</button></div>
                </form>
                {error && <p className="error">{error}</p>}
                {notice && <p className="note">{notice}</p>}
                {issued && (
                    <p>
                        {issued.loginId}의 초기 비밀번호: <code>{issued.password}</code>
                        <br /><span className="note">지금 한 번만 보입니다. 본인에게 직접 전달하세요. 첫 로그인 때 바꿔야 합니다.</span>
                    </p>
                )}
            </div>

            {edit && (
                <div className="panel">
                    <h2>{edit.loginId} 수정</h2>
                    <form onSubmit={save}>
                        <div className="grid">
                            <label>이름<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required maxLength={64} /></label>
                            <label>역할
                                <select value={edit.role} disabled={self} onChange={(e) => setEdit({ ...edit, role: Number(e.target.value) })}>
                                    {Object.entries(ROLE_NAMES).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                                </select>
                            </label>
                            <label>상태
                                <select value={edit.status} disabled={self} onChange={(e) => setEdit({ ...edit, status: Number(e.target.value) })}>
                                    {Object.entries(STATUS_NAMES).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                                </select>
                            </label>
                        </div>
                        {self && <p className="note">자기 계정의 역할 변경과 사용중지는 할 수 없습니다(1406).</p>}
                        <div className="bar">
                            <button disabled={busy || edit.name.trim() === ''}>저장</button>
                            <button type="button" className="link" onClick={() => setEdit(null)}>취소</button>
                        </div>
                    </form>
                </div>
            )}

            <div className="panel">
                <h2>계정 목록</h2>
                {page && (
                    <>
                        <p className="total">전체 {page.total}건</p>
                        <div className="scroll">
                            <table>
                                <thead>
                                    <tr><th>ID</th><th>아이디</th><th>이름</th><th>역할</th><th>상태</th><th>비밀번호</th><th>생성</th><th /></tr>
                                </thead>
                                <tbody>
                                    {page.items.map((a) => (
                                        <tr key={a.accountId}>
                                            <td>{a.accountId}</td>
                                            <td>{a.loginId}{a.accountId === me.accountId && <span className="note"> (나)</span>}</td>
                                            <td>{a.name}</td>
                                            <td>{ROLE_NAMES[a.role] ?? a.role}</td>
                                            <td>{STATUS_NAMES[a.status] ?? a.status}{a.locked && <span className="error"> 잠김</span>}</td>
                                            <td>{a.mustChangePassword ? '초기 비밀번호' : fmt(a.passwordChangedAt)}</td>
                                            <td>{fmt(a.createdAt)}</td>
                                            <td className="actions">
                                                <button className="link" disabled={busy} onClick={() => setEdit(a)}>수정</button>
                                                <button className="link" disabled={busy} onClick={() => reset(a)}>비밀번호 초기화</button>
                                                {a.locked && <button className="link" disabled={busy} onClick={() => unlock(a)}>잠금 해제</button>}
                                                <Link to={`/audit?accountId=${a.accountId}`} go={go}>감사 로그</Link>
                                            </td>
                                        </tr>
                                    ))}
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
