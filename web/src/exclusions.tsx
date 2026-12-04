/**
 * 제재 화면 (01_DESIGN 12.3 7단계 4번): 랭킹별 제재 목록·등록·해제.
 * 규칙은 01_DESIGN 7.8과 관리 API가 판단한다(D-75, D-78). 화면은 조작을 보내고 서버 메시지를 그대로 보여 준다.
 * 검수 화면에서 넘어오면 ?seasonNo=&memberId=로 등록 칸을 채운다.
 *
 * 생성: 2026.12.04 trisakion
 */
import { useEffect, useState, type FormEvent } from 'react';
import { api, Role } from './api';
import { failWith, fmt, Link, type Props } from './rankings';

const PAGE_SIZE = 20;
const SEASON_STATUS = ['', 'SCHEDULED', 'OPEN', 'CLOSED', 'SETTLING', 'REVIEW', 'FINALIZING', 'DELIVERING', 'SETTLED'];

/** 제재 한 행 (/rankings/{id}/exclusions) */
interface Exclusion {
    seasonNo: number;
    memberId: string;
    reason: string;
    createdBy: number;
    createdByName: string | null;
    createdAt: string;
}

export function Exclusions(props: Props) {
    const id = /^\/exclusions\/(\d+)/.exec(props.path)?.[1];
    return id ? <RankingExclusions key={id} {...props} id={Number(id)} /> : <PickRanking {...props} />;
}

/** 제재는 랭킹별이다(D-78). 랭킹 ID를 받거나 랭킹 화면에서 고른다 */
function PickRanking({ go }: Props) {
    const [id, setId] = useState('');
    const submit = (e: FormEvent) => {
        e.preventDefault();
        go(`/exclusions/${Number(id)}`);
    };
    return (
        <section>
            <h2>제재</h2>
            <p className="note">제재는 랭킹별입니다. 랭킹 ID를 넣거나 <Link to="/rankings" go={go}>랭킹</Link>·<Link to="/review" go={go}>검수·전달</Link> 화면에서 넘어옵니다.</p>
            <form onSubmit={submit} className="bar">
                <input type="number" min={1} value={id} onChange={(e) => setId(e.target.value)} placeholder="랭킹 ID" required />
                <button>열기</button>
            </form>
        </section>
    );
}

function RankingExclusions({ me, go, onExpired, id }: Props & { id: number }) {
    const canAct = me.role >= Role.OPERATOR;
    const prefill = new URLSearchParams(location.search);
    const [name, setName] = useState('');
    const [seasons, setSeasons] = useState<{ seasonNo: number; status: number }[]>([]);
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<{ total: number; items: Exclusion[] } | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    // 입력 중인 조건과 적용된 조건을 나눈다. 검색 버튼을 눌러야 다시 읽는다.
    const [fSeason, setFSeason] = useState('');
    const [fMember, setFMember] = useState('');
    const [filter, setFilter] = useState({ seasonNo: '', memberId: '' });
    const [version, setVersion] = useState(0);
    // 등록 칸
    const [seasonNo, setSeasonNo] = useState(prefill.get('seasonNo') ?? '');
    const [memberId, setMemberId] = useState(prefill.get('memberId') ?? '');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        api<{ name: string }>('GET', `/rankings/${id}`).then((d) => setName(d.name), failWith(onExpired, setError));
        api<{ items: { seasonNo: number; status: number }[] }>('GET', `/rankings/${id}/seasons?offset=0&size=20`)
            .then((p) => setSeasons(p.items), () => undefined);
    }, []);

    useEffect(() => {
        const qs = new URLSearchParams({ offset: String(offset), size: String(PAGE_SIZE) });
        if (filter.seasonNo !== '')
            qs.set('seasonNo', filter.seasonNo);
        if (filter.memberId)
            qs.set('memberId', filter.memberId);
        api<{ total: number; items: Exclusion[] }>('GET', `/rankings/${id}/exclusions?${qs}`).then(setPage, failWith(onExpired, setError));
    }, [offset, filter, version]);

    const search = (e: FormEvent) => {
        e.preventDefault();
        setOffset(0);
        setFilter({ seasonNo: fSeason, memberId: fMember.trim() });
    };

    /** 조작 하나를 보내고 목록을 다시 읽는다 */
    const act = async (work: () => Promise<{ redisSynced: boolean }>, done: string) => {
        setError('');
        setNotice('');
        setBusy(true);
        try {
            const r = await work();
            setNotice(r.redisSynced ? done : `${done} Redis 반영이 늦어 순위표는 리컨실러가 1분 안에 맞춥니다.`);
            setVersion((v) => v + 1);
            return true;
        } catch (err) {
            failWith(onExpired, setError)(err);
            return false;
        } finally {
            setBusy(false);
        }
    };

    const create = async (e: FormEvent) => {
        e.preventDefault();
        const n = Number(seasonNo);
        if (n === 0 && !confirm(`${memberId}를 이 랭킹의 모든 시즌(지금·앞으로)에서 제외합니다. 계속할까요?`))
            return;
        const ok = await act(() => api('POST', `/rankings/${id}/exclusions`, { seasonNo: n, memberId: memberId.trim(), reason: reason.trim() }), '등록했습니다.');
        if (ok) {
            setMemberId('');
            setReason('');
        }
    };

    const remove = (x: Exclusion) => {
        if (confirm(`${x.memberId}의 ${x.seasonNo === 0 ? '전 시즌' : `시즌 ${x.seasonNo}`} 제재를 해제합니다. 진행 중 시즌이면 순위표에 다시 오릅니다. 계속할까요?`))
            act(() => api('DELETE', `/rankings/${id}/exclusions/${x.seasonNo}/${encodeURIComponent(x.memberId)}`), '해제했습니다.');
    };

    const seasonText = (n: number) => {
        if (n === 0)
            return '전 시즌';
        const s = seasons.find((r) => r.seasonNo === n);
        return s ? `${n} (${SEASON_STATUS[s.status]})` : String(n);
    };

    return (
        <section>
            <div className="bar"><Link to="/exclusions" go={go}>← 랭킹 선택</Link></div>
            <div className="panel">
                <h2>{name || `랭킹 ${id}`} 제재 <span className="note"><Link to={`/rankings/${id}`} go={go}>ID {id}</Link></span></h2>
                {canAct && (
                    <form onSubmit={create}>
                        <ul className="note">
                            <li>진행 중 시즌: 순위표에서 바로 빠지고 다시 제출해도 오르지 않습니다. 원장에는 기록됩니다.</li>
                            <li>검수 종료 전: 확정에서 순위가 빠지고 보상은 REJECTED입니다.</li>
                            <li>검수 종료 뒤: 순위·보상은 그대로이고 sanctioned 표시만 붙습니다. 회수는 게임 서버가 합니다.</li>
                            <li>시즌 0은 전 시즌입니다. 아직 없는 시즌에는 걸 수 없습니다(1602).</li>
                        </ul>
                        <div className="grid">
                            <label>시즌 (0: 전 시즌)
                                <input type="number" min={0} list="exclusion-seasons" value={seasonNo} onChange={(e) => setSeasonNo(e.target.value)} required />
                                <datalist id="exclusion-seasons">
                                    {seasons.map((s) => <option key={s.seasonNo} value={s.seasonNo}>{SEASON_STATUS[s.status]}</option>)}
                                </datalist>
                            </label>
                            <label>멤버 ID<input value={memberId} onChange={(e) => setMemberId(e.target.value)} required maxLength={64} /></label>
                            <label className="wide">사유 (1~255자)<input value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={255} /></label>
                        </div>
                        <div className="bar"><button disabled={busy || reason.trim() === '' || memberId.trim() === ''}>제재 등록</button></div>
                    </form>
                )}
                {error && <p className="error">{error}</p>}
                {notice && <p className="note">{notice}</p>}
            </div>

            <div className="panel">
                <h2>제재 목록</h2>
                <form onSubmit={search} className="bar">
                    <input type="number" min={0} value={fSeason} onChange={(e) => setFSeason(e.target.value)} placeholder="시즌 (0: 전 시즌)" />
                    <input value={fMember} onChange={(e) => setFMember(e.target.value)} placeholder="멤버 ID (정확히)" maxLength={64} />
                    <button>검색</button>
                </form>
                {page && (
                    <>
                        <div className="scroll">
                            <table>
                                <thead>
                                    <tr><th>시즌</th><th>멤버</th><th>사유</th><th>등록</th><th>등록 시각</th><th /></tr>
                                </thead>
                                <tbody>
                                    {page.items.map((x) => (
                                        <tr key={`${x.seasonNo}:${x.memberId}`}>
                                            <td>{seasonText(x.seasonNo)}</td>
                                            <td>{x.memberId}</td>
                                            <td>{x.reason}</td>
                                            <td>{x.createdBy === 0 ? 'SYSTEM' : x.createdByName ?? x.createdBy}</td>
                                            <td>{fmt(x.createdAt)}</td>
                                            <td>{canAct && <button className="link" disabled={busy} onClick={() => remove(x)}>해제</button>}</td>
                                        </tr>
                                    ))}
                                    {page.items.length === 0 && <tr><td colSpan={6} className="note">제재가 없습니다.</td></tr>}
                                </tbody>
                            </table>
                        </div>
                        <div className="bar">
                            <span className="note">전체 {page.total}건 · 해제는 검수 종료 전(REVIEW까지) 시즌과 전 시즌 제재만 됩니다(1603).</span>
                            <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>이전</button>
                            <button disabled={offset + PAGE_SIZE >= page.total} onClick={() => setOffset(offset + PAGE_SIZE)}>다음</button>
                        </div>
                    </>
                )}
            </div>
        </section>
    );
}
