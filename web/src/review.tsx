/**
 * 검수·전달 화면 (01_DESIGN 12.3 7단계 3번): 작업 대기 시즌, 검수 목록과 보상 공백(D-69), 보류·해제·조기 확정, 강제 종료.
 * 규칙은 01_DESIGN 7.5, 7.7과 관리 API가 판단한다. 화면은 조작을 보내고 서버 메시지를 그대로 보여 준다.
 *
 * 생성: 2026.12.03 trisakion
 */
import { useEffect, useState, type FormEvent } from 'react';
import { api, Role } from './api';
import { failWith, fmt, Link, type Props } from './rankings';

const PAGE_SIZE = 20;
const REVIEW = 5;

/** 작업 대기 시즌 한 행 (/seasons/actionable) */
interface Season {
    rankingId: number;
    rankingCode: string;
    rankingName: string;
    seasonNo: number;
    status: number;
    endAt: string;
    reviewUntil: string | null;
    reviewHold: number;
    remaining: number | null;
}

/** 검수 목록 응답 */
interface ReviewPage {
    total: number;
    participants: number;
    rewardGaps: { from: number; to: number }[];
    items: { memberId: string; rank: number; score: number; rewardCode: string; points: number; previousPoints: number; rejectedCount: number; excluded: boolean }[];
}

export function Review({ me, go, onExpired }: Props) {
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<{ total: number; items: Season[] } | null>(null);
    const [error, setError] = useState('');
    const [selected, setSelected] = useState('');
    // 조작 뒤 목록을 다시 읽는다
    const [version, setVersion] = useState(0);
    const [notice, setNotice] = useState('');
    const changed = (message: string) => {
        setNotice(message);
        setVersion((v) => v + 1);
    };

    useEffect(() => {
        setError('');
        api<{ total: number; items: Season[] }>('GET', `/seasons/actionable?offset=${offset}&size=${PAGE_SIZE}`)
            .then(setPage, failWith(onExpired, setError));
    }, [offset, version]);

    const keyOf = (s: Season) => `${s.rankingId}:${s.seasonNo}`;
    const current = page?.items.find((s) => keyOf(s) === selected);

    return (
        <section>
            <div className="bar">
                <h2>검수·전달</h2>
                <button className="link" onClick={() => changed('')}>새로 고침</button>
            </div>
            <p className="note">검수(REVIEW)와 전달(DELIVERING) 중인 시즌입니다. 오래된 순으로 보여 줍니다.</p>
            {error && <p className="error">{error}</p>}
            {notice && <p className="note">{notice}</p>}
            {page && (
                <>
                    <div className="scroll">
                        <table>
                            <thead>
                                <tr><th>랭킹</th><th>이름</th><th>시즌</th><th>상태</th><th>시즌 종료</th><th>검수 종료</th><th>보류</th><th>남은 전달</th><th /></tr>
                            </thead>
                            <tbody>
                                {page.items.map((s) => (
                                    <tr key={keyOf(s)}>
                                        <td><Link to={`/rankings/${s.rankingId}`} go={go}>{s.rankingCode}</Link></td>
                                        <td>{s.rankingName}</td>
                                        <td>{s.seasonNo}</td>
                                        <td>{s.status === REVIEW ? 'REVIEW' : 'DELIVERING'}</td>
                                        <td>{fmt(s.endAt)}</td>
                                        <td>{s.status === REVIEW ? fmt(s.reviewUntil) : '-'}</td>
                                        <td>{s.reviewHold ? '보류 중' : '-'}</td>
                                        <td>{s.remaining ?? '-'}</td>
                                        <td><button className="link" onClick={() => setSelected(keyOf(s))}>{keyOf(s) === selected ? '보는 중' : '열기'}</button></td>
                                    </tr>
                                ))}
                                {page.items.length === 0 && <tr><td colSpan={9} className="note">작업 대기 시즌이 없습니다.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                    <div className="bar">
                        <span className="note">전체 {page.total}개</span>
                        <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>이전</button>
                        <button disabled={offset + PAGE_SIZE >= page.total} onClick={() => setOffset(offset + PAGE_SIZE)}>다음</button>
                    </div>
                </>
            )}
            {current && (current.status === REVIEW
                ? <ReviewPanel key={`${selected}:${version}`}season={current} canAct={me.role >= Role.OPERATOR} go={go} onExpired={onExpired} onChanged={changed} />
                : <DeliverPanel key={selected} season={current} canAct={me.role >= Role.OPERATOR} onExpired={onExpired} onChanged={changed} />)}
        </section>
    );
}

interface PanelProps {
    season: Season;
    canAct: boolean;
    onExpired: () => void;
    onChanged: (message: string) => void;
}

/**
 * 조작 하나를 보내고 결과 문구를 목록에 넘긴다(강제 종료하면 시즌이 목록에서 빠져 패널이 닫힌다).
 * @returns 보내기, 진행 중, 오류
 */
function useAction(onExpired: () => void, onChanged: (message: string) => void) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const run = async (method: string, path: string, done: string, body?: unknown) => {
        setError('');
        setBusy(true);
        try {
            const r = await api<{ changed: boolean }>(method, path, body);
            onChanged(r.changed ? done : '이미 그 상태입니다.');
        } catch (err) {
            failWith(onExpired, setError)(err);
        } finally {
            setBusy(false);
        }
    };
    return { run, busy, error };
}

function ReviewPanel({ season: s, canAct, go, onExpired, onChanged }: PanelProps & { go: (to: string) => void }) {
    const base = `/rankings/${s.rankingId}/seasons/${s.seasonNo}`;
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<ReviewPage | null>(null);
    const [loadError, setLoadError] = useState('');
    const { run, busy, error } = useAction(onExpired, onChanged);

    useEffect(() => {
        setLoadError('');
        api<ReviewPage>('GET', `${base}/review?offset=${offset}&size=${PAGE_SIZE}`).then(setPage, failWith(onExpired, setLoadError));
    }, [offset]);

    const finalize = () => {
        if (confirm('검수를 지금 끝냅니다. 정산 잡이 다음 주기에 확정하고, 이 뒤에 등록한 제재는 확정에서 빠지지 않습니다. 계속할까요?'))
            run('POST', `${base}/review/finalize`, '검수를 끝냈습니다. 정산 잡이 다음 주기에 확정합니다.');
    };

    return (
        <div className="panel">
            <h2>{s.rankingName} 시즌 {s.seasonNo} 검수</h2>
            <p className="note">검수 종료 {fmt(s.reviewUntil)}{s.reviewHold ? ' · 보류 중 (해제할 때까지 확정하지 않음)' : ''}</p>
            {canAct && (
                <div className="bar">
                    {s.reviewHold
                        ? <button disabled={busy} onClick={() => run('DELETE', `${base}/review/hold`, '보류를 해제했습니다. 검수 종료가 지났으면 정산 잡이 다음 주기에 확정합니다.')}>보류 해제</button>
                        : <button disabled={busy} onClick={() => run('POST', `${base}/review/hold`, '보류했습니다. 해제할 때까지 확정하지 않습니다.')}>보류</button>}
                    <button disabled={busy || s.reviewHold === 1} onClick={finalize}>조기 확정</button>
                </div>
            )}
            {error && <p className="error">{error}</p>}
            {loadError && <p className="error">{loadError}</p>}
            {page && (
                <>
                    <h3>보상 공백</h3>
                    {page.rewardGaps.length === 0
                        ? <p className="note">없습니다. (가순위 참가자 {page.participants}명 기준)</p>
                        : (
                            <p className="error">
                                {page.rewardGaps.map((g) => (g.from === g.to ? `${g.from}위` : `${g.from}~${g.to}위`)).join(', ')}가 어느 보상 구간에도 들지 않습니다.
                                {' '}가순위 참가자 {page.participants}명(제재 전) 기준 예상입니다. 의도한 공백이 아니면 확정 전에{' '}
                                <Link to={`/rankings/${s.rankingId}`} go={go}>랭킹의 보상 구간</Link>을 고칩니다. 확정(FINALIZING) 때 구간이 고정됩니다.
                            </p>
                        )}
                    <h3>검수 대상</h3>
                    <p className="note">보상 구간 안에서 어뷰징 포인트나 검증 거부가 있는 멤버입니다. 포인트는 판정이 아니라 지표입니다. 제재 링크는 제재 화면에 이 시즌·멤버를 채워 엽니다.</p>
                    <div className="scroll">
                        <table>
                            <thead>
                                <tr><th>멤버</th><th>가순위</th><th>스코어</th><th>예상 보상</th><th>포인트</th><th>직전 시즌</th><th>거부</th><th>제재</th></tr>
                            </thead>
                            <tbody>
                                {page.items.map((c) => (
                                    <tr key={c.memberId}>
                                        <td>{c.memberId}</td><td>{c.rank}</td><td>{c.score}</td><td>{c.rewardCode}</td>
                                        <td>{c.points}</td><td>{c.previousPoints}</td><td>{c.rejectedCount}</td><td>{c.excluded ? '제재됨' : <Link to={`/exclusions/${s.rankingId}?seasonNo=${s.seasonNo}&memberId=${encodeURIComponent(c.memberId)}`} go={go}>제재</Link>}</td>
                                    </tr>
                                ))}
                                {page.items.length === 0 && <tr><td colSpan={8} className="note">검수 대상이 없습니다.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                    <div className="bar">
                        <span className="note">전체 {page.total}명</span>
                        <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>이전</button>
                        <button disabled={offset + PAGE_SIZE >= page.total} onClick={() => setOffset(offset + PAGE_SIZE)}>다음</button>
                    </div>
                </>
            )}
        </div>
    );
}

function DeliverPanel({ season: s, canAct, onExpired, onChanged }: PanelProps) {
    const [reason, setReason] = useState('');
    const { run, busy, error } = useAction(onExpired, onChanged);

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (confirm(`남은 보상 ${s.remaining}건을 포기하고 시즌을 끝냅니다. 되돌릴 수 없습니다. 계속할까요?`))
            run('POST', `/rankings/${s.rankingId}/seasons/${s.seasonNo}/force-settle`, '강제 종료했습니다. 남은 보상은 더 전달되지 않습니다.', { reason: reason.trim() });
    };

    return (
        <div className="panel">
            <h2>{s.rankingName} 시즌 {s.seasonNo} 전달</h2>
            <p className="note">남은 전달 {s.remaining}건. 게임 서버가 보상 목록을 가져가 처리 완료를 보내면 줄어듭니다.</p>
            {canAct && (
                <form onSubmit={submit}>
                    <h3>강제 종료</h3>
                    <p className="note">게임 서버가 끝내 가져가지 않는 보상을 포기할 때만 씁니다. 남은 보상은 보상 목록에 더 나오지 않습니다.</p>
                    <label>사유 (1~255자)<input value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={255} /></label>
                    <div className="bar"><button disabled={busy || reason.trim() === ''}>강제 종료</button></div>
                </form>
            )}
            {error && <p className="error">{error}</p>}
        </div>
    );
}
