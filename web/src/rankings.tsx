/**
 * 랭킹 화면 (01_DESIGN 12.3 7단계 2번): 목록, 등록, 조회·수정, 시즌 이력, 보상 구간 교체.
 * 검증은 관리 API가 한다(01_DESIGN 2.7, 2.8). 화면은 입력 형식만 맞추고 서버 메시지를 그대로 보여 준다.
 * 시각은 브라우저 시간대로 입력·표시하고 API에는 UTC ISO 8601로 보낸다.
 *
 * 생성: 2026.12.03 trisakion
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, errorText, Role, UNAUTHORIZED, type Me } from './api';

type Opt = [number, string];

const STATUS: Opt[] = [[1, 'ACTIVE'], [2, 'PAUSED (제출 거부)'], [3, 'ENDED (되돌릴 수 없음)']];
const UPDATE_RULE: Opt[] = [[1, 'BEST (최고 기록)'], [2, 'SUM (증분 누적)']];
const SORT_ORDER: Opt[] = [[1, 'DESC (큰 값이 위)'], [2, 'ASC (작은 값이 위)']];
const TIME_UNIT: Opt[] = [[1, 'MS'], [2, 'SEC'], [3, 'MIN'], [4, 'DAY']];
const CYCLE_TYPE: Opt[] = [[0, 'NONE (반복 없음)'], [1, 'DAILY'], [2, 'WEEKLY'], [3, 'MONTHLY (시작일 1~28일)'], [4, 'FIXED (길이 지정)']];
const RANGE_TYPE: Opt[] = [[1, 'RANK (순위)'], [2, 'PERCENT (백분율)']];
const SEASON_STATUS: Opt[] = [[1, 'SCHEDULED'], [2, 'OPEN'], [3, 'CLOSED'], [4, 'SETTLING'], [5, 'REVIEW'], [6, 'FINALIZING'], [7, 'DELIVERING'], [8, 'SETTLED']];

const PAGE_SIZE = 20;

/** 보상 구간 (ranking_reward_tier) */
interface Tier {
    tierNo: number;
    rangeType: number;
    rangeFrom: number;
    rangeTo: number;
    rewardCode: string;
}

/** 목록 한 행 */
interface RankingItem {
    rankingId: number;
    rankingCode: string;
    name: string;
    status: number;
    updateRule: number;
    sortOrder: number;
    cycleType: number;
    startAt: string;
    endAt: string | null;
    updatedAt: string;
}

/** 조회 응답 (정의 필드는 FIELDS의 key로 읽는다) */
interface Definition extends Record<string, unknown> {
    rankingId: number;
    timeBits: number;
    tiers: Tier[];
    createdAt: string;
    updatedAt: string;
}

/**
 * 입력 칸 종류. 폼 값은 모두 문자열로 두고 보낼 때 바꾼다.
 * nullInt·nullTime·json은 비우면 null이다.
 */
type Kind = 'text' | 'timezone' | 'int' | 'nullInt' | 'select' | 'time' | 'nullTime' | 'json';

/** 브라우저가 아는 IANA 시간대. 서버(Node)도 같은 ICU 이름을 받는다 */
const TIMEZONES: string[] = Intl.supportedValuesOf('timeZone');

interface Field {
    key: string;
    label: string;
    kind: Kind;
    options?: Opt[];
    /** 등록 후 바꿀 수 없다 (순위 규칙, 01_DESIGN 2.8) */
    fixed?: boolean;
}

const FIELDS: Field[] = [
    { key: 'rankingCode', label: '랭킹 코드 (영문·숫자·._-)', kind: 'text', fixed: true },
    { key: 'name', label: '이름', kind: 'text' },
    { key: 'status', label: '상태', kind: 'select', options: STATUS },
    { key: 'updateRule', label: '갱신 규칙', kind: 'select', options: UPDATE_RULE, fixed: true },
    { key: 'sortOrder', label: '정렬', kind: 'select', options: SORT_ORDER, fixed: true },
    { key: 'scoreMax', label: '스코어 상한', kind: 'int', fixed: true },
    { key: 'timeUnit', label: '동점 처리 시간 단위', kind: 'select', options: TIME_UNIT, fixed: true },
    { key: 'timezone', label: '시즌 경계 시간대 (IANA)', kind: 'timezone' },
    { key: 'startAt', label: '시작 (브라우저 시각)', kind: 'time' },
    { key: 'endAt', label: '종료 (비우면 없음)', kind: 'nullTime' },
    { key: 'cycleType', label: '시즌 주기', kind: 'select', options: CYCLE_TYPE },
    { key: 'cycleValue', label: 'FIXED 길이(초, FIXED만)', kind: 'nullInt' },
    { key: 'waitPeriod', label: '시즌 사이 대기(초)', kind: 'int' },
    { key: 'settleDelay', label: '정산 시작 유예(초)', kind: 'int' },
    { key: 'reviewPeriod', label: '검수 기간(초)', kind: 'int' },
    { key: 'topSize', label: '영구 보관 상위 인원', kind: 'int' },
    { key: 'historyRetention', label: '백업 보관 일수 (0: 무기한)', kind: 'int' },
    { key: 'maxDelta', label: 'SUM 1회 최대 증분 (비우면 없음)', kind: 'nullInt' },
    { key: 'maxSubmitPerMin', label: '멤버별 분당 최대 제출 (비우면 없음)', kind: 'nullInt' },
    { key: 'suspicionConfig', label: '어뷰징 탐지 규칙 JSON (비우면 끔, 01_DESIGN 9.3)', kind: 'json' },
];

type Form = Record<string, string>;

/** 등록 화면 기본값 (API 기본값과 같다) */
const CREATE_DEFAULTS: Form = {
    rankingCode: '', name: '', status: '1', updateRule: '1', sortOrder: '1', scoreMax: '', timeUnit: '2',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, startAt: '', endAt: '', cycleType: '2', cycleValue: '',
    waitPeriod: '0', settleDelay: '600', reviewPeriod: '86400', topSize: '100', historyRetention: '90',
    maxDelta: '', maxSubmitPerMin: '', suspicionConfig: '',
};

/**
 * 옵션 표시 이름
 * @param options 옵션
 * @param v 코드
 * @returns 이름 (모르는 코드는 숫자)
 */
function optLabel(options: Opt[], v: number): string {
    return options.find(([k]) => k === v)?.[1] ?? String(v);
}

/**
 * 시각 표시 (브라우저 시간대)
 * @param iso ISO 8601
 * @returns 표시 문구
 */
export function fmt(iso: string | null): string {
    return iso ? new Date(iso).toLocaleString('ko-KR', { hour12: false }) : '-';
}

/**
 * datetime-local 입력 값 (브라우저 시간대, 초까지)
 * @param iso ISO 8601
 * @returns YYYY-MM-DDTHH:mm:ss
 */
function localInput(iso: string): string {
    const d = new Date(iso);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

/**
 * 정의 값을 폼 문자열로
 * @param f 칸
 * @param v 값
 * @returns 폼 문자열
 */
function toForm(f: Field, v: unknown): string {
    if (v === null || v === undefined)
        return '';
    if (f.kind === 'time' || f.kind === 'nullTime')
        return localInput(v as string);
    if (f.kind === 'json')
        return JSON.stringify(v, null, 2);
    return String(v);
}

/**
 * 폼 문자열을 API 값으로
 * @param f 칸
 * @param s 폼 문자열
 * @returns API 값 (JSON 형식 오류는 Error)
 */
function toValue(f: Field, s: string): unknown {
    switch (f.kind) {
        case 'int':
        case 'select': return Number(s);
        case 'nullInt': return s === '' ? null : Number(s);
        case 'time': return new Date(s).toISOString();
        case 'nullTime': return s === '' ? null : new Date(s).toISOString();
        case 'json':
            if (s.trim() === '')
                return null;
            try {
                return JSON.parse(s);
            } catch {
                throw new Error(`${f.label}: JSON 형식이 맞지 않습니다.`);
            }
        default: return s;
    }
}

/**
 * 실패 처리. 세션이 끝났으면 로그인 화면으로, 아니면 메시지를 보여 준다.
 * @param onExpired 세션 만료 처리
 * @param setError 메시지 표시
 * @returns catch에 넘길 함수
 */
export function failWith(onExpired: () => void, setError: (s: string) => void) {
    return (err: unknown) => {
        if (err instanceof ApiError && err.result === UNAUTHORIZED)
            onExpired();
        else
            setError(err instanceof ApiError || !(err instanceof Error) ? errorText(err) : err.message);
    };
}

export interface Props {
    me: Me;
    path: string;
    go: (to: string) => void;
    onExpired: () => void;
}

export function Rankings(props: Props) {
    const { path } = props;
    if (path === '/rankings/new' && props.me.role >= Role.OPERATOR)
        return <RankingCreate {...props} />;
    const id = /^\/rankings\/(\d+)$/.exec(path)?.[1];
    if (id)
        return <RankingDetail key={id} {...props} id={Number(id)} />;
    return <RankingList {...props} />;
}

/** 경로 이동 링크 */
export function Link({ to, go, children }: { to: string; go: (to: string) => void; children: ReactNode }) {
    return <a href={to} onClick={(e) => { e.preventDefault(); go(to); }}>{children}</a>;
}

/** 페이지 번호를 10개씩 묶어 보여 준다 */
const PAGE_BLOCK = 10;

/**
 * 페이지 이동 `<< < 1 2 3 > >>`. <<·>>는 처음·끝, <·>는 한 페이지씩 옮긴다. 현재 페이지는 굵게 표시하고 누를 수 없다.
 * @param offset 현재 시작 위치
 * @param size 페이지 크기
 * @param total 전체 건수
 * @param onChange 새 시작 위치
 */
export function Pager({ offset, size, total, onChange }: { offset: number; size: number; total: number; onChange: (offset: number) => void }) {
    const last = Math.max(0, Math.ceil(total / size) - 1);
    const cur = Math.floor(offset / size);
    const start = Math.floor(cur / PAGE_BLOCK) * PAGE_BLOCK;
    const pages = Array.from({ length: Math.min(PAGE_BLOCK, last - start + 1) }, (_, i) => start + i);
    const to = (p: number) => onChange(p * size);
    return (
        <span className="pager">
            <button className="link" disabled={cur === 0} onClick={() => to(0)} title="처음">{'<<'}</button>
            <button className="link" disabled={cur === 0} onClick={() => to(cur - 1)} title="이전">{'<'}</button>
            {pages.map((p) => p === cur
                ? <strong key={p} aria-current="page">{p + 1}</strong>
                : <button key={p} className="link" onClick={() => to(p)}>{p + 1}</button>)}
            <button className="link" disabled={cur >= last} onClick={() => to(cur + 1)} title="다음">{'>'}</button>
            <button className="link" disabled={cur >= last} onClick={() => to(last)} title="끝">{'>>'}</button>
        </span>
    );
}

function RankingList({ me, go, onExpired }: Props) {
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<{ total: number; items: RankingItem[] } | null>(null);
    const [error, setError] = useState('');
    // 입력 중인 조건과 적용된 조건을 나눈다. 검색 버튼을 눌러야 다시 읽는다.
    const [name, setName] = useState('');
    const [status, setStatus] = useState('');
    const [filter, setFilter] = useState({ name: '', status: '' });

    useEffect(() => {
        setError('');
        const qs = new URLSearchParams({ offset: String(offset), size: String(PAGE_SIZE) });
        if (filter.name)
            qs.set('name', filter.name);
        if (filter.status)
            qs.set('status', filter.status);
        api<{ total: number; items: RankingItem[] }>('GET', `/rankings?${qs}`)
            .then(setPage, failWith(onExpired, setError));
    }, [offset, filter]);

    const search = (e: FormEvent) => {
        e.preventDefault();
        setOffset(0);
        setFilter({ name: name.trim(), status });
    };

    return (
        <section>
            <div className="bar">
                <h2>랭킹</h2>
                {me.role >= Role.OPERATOR && <button onClick={() => go('/rankings/new')}>등록</button>}
            </div>
            <form onSubmit={search} className="bar">
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="이름 (부분 일치)" maxLength={128} />
                <select value={status} onChange={(e) => setStatus(e.target.value)}>
                    <option value="">상태 전체</option>
                    {STATUS.map(([k, l]) => <option key={k} value={k}>{l.split(' ')[0]}</option>)}
                </select>
                <button>검색</button>
            </form>
            {error && <p className="error">{error}</p>}
            {page && (
                <>
                    <p className="total">전체 {page.total}개</p>
                    <div className="scroll">
                        <table>
                            <thead>
                                <tr><th>ID</th><th>코드</th><th>이름</th><th>상태</th><th>규칙</th><th>주기</th><th>시작</th><th>종료</th><th>수정</th></tr>
                            </thead>
                            <tbody>
                                {page.items.map((r) => (
                                    <tr key={r.rankingId}>
                                        <td>{r.rankingId}</td>
                                        <td><Link to={`/rankings/${r.rankingId}`} go={go}>{r.rankingCode}</Link></td>
                                        <td>{r.name}</td>
                                        <td>{optLabel(STATUS, r.status).split(' ')[0]}</td>
                                        <td>{optLabel(UPDATE_RULE, r.updateRule).split(' ')[0]} · {optLabel(SORT_ORDER, r.sortOrder).split(' ')[0]}</td>
                                        <td>{optLabel(CYCLE_TYPE, r.cycleType).split(' ')[0]}</td>
                                        <td>{fmt(r.startAt)}</td>
                                        <td>{fmt(r.endAt)}</td>
                                        <td>{fmt(r.updatedAt)}</td>
                                    </tr>
                                ))}
                                {page.items.length === 0 && <tr><td colSpan={9} className="note">랭킹이 없습니다.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                    <Pager offset={offset} size={PAGE_SIZE} total={page.total} onChange={setOffset} />
                </>
            )}
        </section>
    );
}

/**
 * 정의 입력 칸 묶음
 * @param mode create: 모든 칸, edit: 순위 규칙 칸은 잠금
 */
function DefinitionFields({ form, setForm, mode, disabled }: { form: Form; setForm: (f: Form) => void; mode: 'create' | 'edit'; disabled: boolean }) {
    const set = (key: string, value: string) => setForm({ ...form, [key]: value });
    return (
        <div className="grid">
            {FIELDS.map((f) => {
                const off = disabled || (mode === 'edit' && f.fixed);
                const value = form[f.key];
                const onChange = (e: { target: { value: string } }) => set(f.key, e.target.value);
                let input;
                if (f.kind === 'select') {
                    // 등록은 ACTIVE·PAUSED만 고른다
                    const options = f.key === 'status' && mode === 'create' ? f.options!.slice(0, 2) : f.options!;
                    input = <select value={value} onChange={onChange} disabled={off}>{options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
                } else if (f.kind === 'timezone') {
                    // 저장된 값이 목록에 없으면(별칭 등) 그 값도 보여 준다
                    const zones = TIMEZONES.includes(value) ? TIMEZONES : [value, ...TIMEZONES];
                    input = <select value={value} onChange={onChange} disabled={off}>{zones.map((z) => <option key={z} value={z}>{z}</option>)}</select>;
                } else if (f.kind === 'json') {
                    input = <textarea value={value} onChange={onChange} disabled={off} rows={5} spellCheck={false}
                        placeholder='{"rules": {"REJECTED": {"weight": 10}}}' />;
                } else if (f.kind === 'time' || f.kind === 'nullTime') {
                    input = <input type="datetime-local" step={1} value={value} onChange={onChange} disabled={off} required={f.kind === 'time'} />;
                } else if (f.kind === 'text') {
                    input = <input value={value} onChange={onChange} disabled={off} required maxLength={f.key === 'name' ? 128 : 64} />;
                } else {
                    input = <input type="number" min={0} step={1} value={value} onChange={onChange} disabled={off} required={f.kind === 'int'} />;
                }
                return <label key={f.key} className={f.kind === 'json' ? 'wide' : undefined}>{f.label}{input}</label>;
            })}
        </div>
    );
}

/** 보상 구간 편집 표 (01_DESIGN 2.6) */
function TierRows({ tiers, onChange, disabled }: { tiers: Tier[]; onChange: (t: Tier[]) => void; disabled: boolean }) {
    const set = (i: number, patch: Partial<Tier>) => onChange(tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)));
    const add = () => {
        const last = tiers[tiers.length - 1];
        const from = last ? last.rangeTo + 1 : 1;
        onChange([...tiers, { tierNo: Math.max(0, ...tiers.map((t) => t.tierNo)) + 1, rangeType: last?.rangeType ?? 1, rangeFrom: from, rangeTo: from, rewardCode: '' }]);
    };
    const num = (s: string) => (s === '' ? 0 : Number(s));
    return (
        <>
            <div className="scroll">
                <table>
                    <thead><tr><th>번호</th><th>기준</th><th>시작 (포함)</th><th>끝 (포함)</th><th>보상 코드</th><th /></tr></thead>
                    <tbody>
                        {tiers.map((t, i) => (
                            <tr key={i}>
                                <td><input type="number" min={1} max={65535} value={t.tierNo} onChange={(e) => set(i, { tierNo: num(e.target.value) })} disabled={disabled} required /></td>
                                <td>
                                    <select value={t.rangeType} onChange={(e) => set(i, { rangeType: Number(e.target.value) })} disabled={disabled}>
                                        {RANGE_TYPE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                    </select>
                                </td>
                                <td><input type="number" min={1} value={t.rangeFrom} onChange={(e) => set(i, { rangeFrom: num(e.target.value) })} disabled={disabled} required /></td>
                                <td><input type="number" min={1} value={t.rangeTo} onChange={(e) => set(i, { rangeTo: num(e.target.value) })} disabled={disabled} required /></td>
                                <td><input value={t.rewardCode} onChange={(e) => set(i, { rewardCode: e.target.value })} disabled={disabled} required maxLength={64} /></td>
                                <td>{!disabled && <button type="button" className="link" onClick={() => onChange(tiers.filter((_, j) => j !== i))}>삭제</button>}</td>
                            </tr>
                        ))}
                        {tiers.length === 0 && <tr><td colSpan={6} className="note">보상 구간이 없습니다.</td></tr>}
                    </tbody>
                </table>
            </div>
            {!disabled && <div className="bar"><button type="button" className="link" onClick={add}>구간 추가</button></div>}
        </>
    );
}

function RankingCreate({ go, onExpired }: Props) {
    const [form, setForm] = useState<Form>(CREATE_DEFAULTS);
    const [tiers, setTiers] = useState<Tier[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        setBusy(true);
        try {
            const body: Record<string, unknown> = { tiers };
            for (const f of FIELDS)
                body[f.key] = toValue(f, form[f.key]);
            const { rankingId } = await api<{ rankingId: number }>('POST', '/rankings', body);
            go(`/rankings/${rankingId}`);
        } catch (err) {
            failWith(onExpired, setError)(err);
        } finally {
            setBusy(false);
        }
    };

    return (
        <section>
            <div className="bar"><Link to="/rankings" go={go}>← 목록</Link></div>
            <form onSubmit={submit} className="panel">
                <h2>랭킹 등록</h2>
                <p className="note">시작은 지금 + 1분 이후여야 합니다. 시즌은 워커 스케줄러가 다음 주기에 만듭니다. 순위 규칙(코드·갱신 규칙·정렬·스코어 상한·시간 단위)은 등록 뒤 바꿀 수 없습니다.</p>
                <DefinitionFields form={form} setForm={setForm} mode="create" disabled={busy} />
                <h3>보상 구간</h3>
                <TierRows tiers={tiers} onChange={setTiers} disabled={busy} />
                {error && <p className="error">{error}</p>}
                <div className="bar"><button disabled={busy}>등록</button></div>
            </form>
        </section>
    );
}

/** 시즌 이력 한 행 (/rankings/{id}/seasons) */
interface SeasonRow {
    seasonNo: number;
    status: number;
    startAt: string;
    endAt: string;
    reviewUntil: string | null;
    reviewHold: number;
    participants: number | null;
    settledAt: string | null;
    forcedBy: number | null;
    forcedByName: string | null;
    forcedReason: string | null;
}

/** 시즌 이력 (모든 상태, 최신 시즌부터). 검수·전달 조작은 검수·전달 화면에서 한다 */
function SeasonHistory({ id, go, onExpired }: { id: number; go: (to: string) => void; onExpired: () => void }) {
    const [offset, setOffset] = useState(0);
    const [page, setPage] = useState<{ total: number; items: SeasonRow[] } | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        setError('');
        api<{ total: number; items: SeasonRow[] }>('GET', `/rankings/${id}/seasons?offset=${offset}&size=${PAGE_SIZE}`)
            .then(setPage, failWith(onExpired, setError));
    }, [offset]);

    return (
        <div className="panel">
            <h2>시즌 이력</h2>
            <p className="note">모든 시즌을 최신 순으로 보여 줍니다. 검수(REVIEW)·전달(DELIVERING) 조작은 <Link to="/review" go={go}>검수·전달</Link>에서 합니다.</p>
            {error && <p className="error">{error}</p>}
            {page && (
                <>
                    <p className="total">전체 {page.total}개</p>
                    <div className="scroll">
                        <table>
                            <thead>
                                <tr><th>시즌</th><th>상태</th><th>시작 (포함)</th><th>종료 (미포함)</th><th>검수 종료</th><th>확정 참가자</th><th>완료</th><th>강제 종료</th></tr>
                            </thead>
                            <tbody>
                                {page.items.map((s) => (
                                    <tr key={s.seasonNo}>
                                        <td>{s.seasonNo}</td>
                                        <td>{optLabel(SEASON_STATUS, s.status)}{s.reviewHold ? ' (보류)' : ''}</td>
                                        <td>{fmt(s.startAt)}</td>
                                        <td>{fmt(s.endAt)}</td>
                                        <td>{fmt(s.reviewUntil)}</td>
                                        <td>{s.participants ?? '-'}</td>
                                        <td>{fmt(s.settledAt)}</td>
                                        <td>{s.forcedBy === null ? '-' : `${s.forcedByName ?? s.forcedBy}: ${s.forcedReason}`}</td>
                                    </tr>
                                ))}
                                {page.items.length === 0 && <tr><td colSpan={8} className="note">시즌이 없습니다. 새 랭킹은 스케줄러가 곧 만듭니다.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                    <Pager offset={offset} size={PAGE_SIZE} total={page.total} onChange={setOffset} />
                </>
            )}
        </div>
    );
}

function RankingDetail({ me, go, onExpired, id }: Props & { id: number }) {
    const canEdit = me.role >= Role.OPERATOR;
    const [def, setDef] = useState<Definition | null>(null);
    const [initial, setInitial] = useState<Form>({});
    const [form, setForm] = useState<Form>({});
    const [tiers, setTiers] = useState<Tier[]>([]);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [tierError, setTierError] = useState('');
    const [tierNotice, setTierNotice] = useState('');
    const [busy, setBusy] = useState(false);

    // 정의만 다시 채운다. 보상 구간은 따로 저장하므로 정의 저장이 고치던 구간을 덮어쓰지 않게 한다.
    const load = (d: Definition) => {
        const f: Form = {};
        for (const field of FIELDS)
            f[field.key] = toForm(field, d[field.key]);
        setDef(d);
        setInitial(f);
        setForm(f);
    };

    useEffect(() => {
        api<Definition>('GET', `/rankings/${id}`).then((d) => {
            load(d);
            setTiers(d.tiers);
        }, failWith(onExpired, setError));
    }, [id]);

    const save = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        setNotice('');
        // 바꾼 칸만 보낸다(PATCH). 순위 규칙 칸은 보내면 2001이다.
        const patch: Record<string, unknown> = {};
        try {
            for (const f of FIELDS)
                if (!f.fixed && form[f.key] !== initial[f.key])
                    patch[f.key] = toValue(f, form[f.key]);
        } catch (err) {
            return failWith(onExpired, setError)(err);
        }
        if (Object.keys(patch).length === 0)
            return setNotice('바꾼 값이 없습니다.');
        if (patch.status === 3 && !confirm('ENDED는 되돌릴 수 없습니다. 이 랭킹을 종료할까요?'))
            return;
        setBusy(true);
        try {
            load(await api<Definition>('PATCH', `/rankings/${id}`, patch));
            setNotice('저장했습니다. 게임 서버 API에는 최대 30초 뒤 반영됩니다.');
        } catch (err) {
            failWith(onExpired, setError)(err);
        } finally {
            setBusy(false);
        }
    };

    const saveTiers = async (e: FormEvent) => {
        e.preventDefault();
        setTierError('');
        setTierNotice('');
        setBusy(true);
        try {
            const res = await api<{ tiers: Tier[] }>('PUT', `/rankings/${id}/tiers`, { tiers });
            setTiers(res.tiers);
            setTierNotice('저장했습니다. 아직 확정(FINALIZING)에 들어가지 않은 시즌부터 적용됩니다.');
        } catch (err) {
            failWith(onExpired, setTierError)(err);
        } finally {
            setBusy(false);
        }
    };

    return (
        <section>
            <div className="bar"><Link to="/rankings" go={go}>← 목록</Link></div>
            {!def ? (error && <p className="error">{error}</p>) : (
                <>
                    <div className="panel">
                        <h2>{form.name} <span className="note">ID {def.rankingId} · {form.rankingCode}</span></h2>
                        <p className="note">
                            시간 비트 {def.timeBits} · 등록 {fmt(def.createdAt)} · 수정 {fmt(def.updatedAt)} · <Link to={`/exclusions/${id}`} go={go}>제재</Link>
                        </p>
                    </div>

                    <SeasonHistory id={id} go={go} onExpired={onExpired} />

                    <form onSubmit={save} className="panel">
                        <h2>정의</h2>
                        {canEdit && <p className="note">바꾼 칸만 저장합니다. 시즌 일정(시간대·시작·주기·FIXED 길이·대기)은 첫 시즌 시작 전까지만 바꿀 수 있습니다. 종료를 앞당기면 걸친 시즌이 그 시각에 끝납니다.</p>}
                        <DefinitionFields form={form} setForm={setForm} mode="edit" disabled={!canEdit || busy} />
                        {error && <p className="error">{error}</p>}
                        {notice && <p className="note">{notice}</p>}
                        {canEdit && <div className="bar"><button disabled={busy}>저장</button><button type="button" className="link" onClick={() => setForm(initial)}>되돌리기</button></div>}
                    </form>

                    <form onSubmit={saveTiers} className="panel">
                        <h2>보상 구간</h2>
                        <TierRows tiers={tiers} onChange={setTiers} disabled={!canEdit || busy} />
                        {tierError && <p className="error">{tierError}</p>}
                        {tierNotice && <p className="note">{tierNotice}</p>}
                        {canEdit && <div className="bar"><button disabled={busy}>보상 구간 저장</button></div>}
                    </form>
                </>
            )}
        </section>
    );
}
