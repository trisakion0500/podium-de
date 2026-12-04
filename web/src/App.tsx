/**
 * 운영 웹 셸 (01_DESIGN 12.3 7단계, D-85): 로그인, 초기 비밀번호 변경 강제, 역할별 메뉴.
 * 화면 내 경로는 pathname으로 고른다. 관리 API가 화면 내 경로에 index.html을 주므로 새로 고침해도 같은 화면이다.
 *
 * 생성: 2026.12.01 trisakion
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, errorText, Role, ROLE_NAMES, UNAUTHORIZED, type Me } from './api';
import { Accounts } from './accounts';
import { Audit } from './audit';
import { Exclusions } from './exclusions';
import { Rankings } from './rankings';
import { Review } from './review';

/** 메뉴. minRole 미만이면 메뉴에 나오지 않는다 (API가 같은 기준으로 다시 거부한다) */
const MENU: { path: string; label: string; minRole: number }[] = [
    { path: '/rankings', label: '랭킹', minRole: Role.VIEWER },
    { path: '/review', label: '검수·전달', minRole: Role.VIEWER },
    { path: '/exclusions', label: '제재', minRole: Role.VIEWER },
    { path: '/accounts', label: '계정', minRole: Role.ADMIN },
    { path: '/audit', label: '감사 로그', minRole: Role.ADMIN },
];

export function App() {
    // undefined: 확인 중, null: 로그인 안 됨
    const [me, setMe] = useState<Me | null | undefined>(undefined);
    const [path, setPath] = useState(location.pathname);
    const [loadError, setLoadError] = useState('');

    useEffect(() => {
        api<Me>('GET', '/auth/me').then(setMe, (err) => {
            if (err instanceof ApiError && err.result === UNAUTHORIZED)
                setMe(null);
            else
                setLoadError(errorText(err));
        });
        const onPop = () => setPath(location.pathname);
        addEventListener('popstate', onPop);
        return () => removeEventListener('popstate', onPop);
    }, []);

    const go = (to: string) => {
        history.pushState(null, '', to);
        setPath(to);
    };

    if (loadError)
        return <Center><p className="error">{loadError}</p></Center>;
    if (me === undefined)
        return null;
    if (me === null)
        return <Login onDone={setMe} />;
    if (me.mustChangePassword)
        return <Center><PasswordForm me={me} forced onDone={setMe} onExpired={() => setMe(null)} /></Center>;
    return <Shell me={me} path={path} go={go} setMe={setMe} />;
}

/** 가운데 카드 하나짜리 화면 (로그인·비밀번호 변경 강제) */
function Center({ children }: { children: ReactNode }) {
    return <div className="center"><div className="card">{children}</div></div>;
}

function Login({ onDone }: { onDone: (me: Me) => void }) {
    const [loginId, setLoginId] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
            onDone(await api<Me>('POST', '/auth/login', { loginId, password }));
        } catch (err) {
            setError(errorText(err));
            setPassword('');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Center>
            <h1>Podium 운영</h1>
            <form onSubmit={submit}>
                <label>아이디<input value={loginId} onChange={(e) => setLoginId(e.target.value)} autoComplete="username" maxLength={64} required autoFocus /></label>
                <label>비밀번호<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" maxLength={128} required /></label>
                {error && <p className="error">{error}</p>}
                <button disabled={busy}>로그인</button>
            </form>
        </Center>
    );
}

/**
 * 비밀번호 변경. 성공하면 서버가 다른 세션을 모두 끝내고 이 화면에 새 세션 쿠키를 준다.
 * forced: 초기 비밀번호라 바꾸기 전에는 다른 화면을 쓸 수 없다(1403).
 */
function PasswordForm({ me, forced, onDone, onExpired }: { me: Me; forced?: boolean; onDone: (me: Me) => void; onExpired: () => void }) {
    const [current, setCurrent] = useState('');
    const [next, setNext] = useState('');
    const [confirm, setConfirm] = useState('');
    const [error, setError] = useState('');
    const [done, setDone] = useState(false);
    const [busy, setBusy] = useState(false);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        setDone(false);
        // 길이·아이디와 같음은 서버가 판단한다(2008). 화면은 입력 실수만 막는다.
        if (next !== confirm)
            return setError('새 비밀번호와 확인이 다릅니다.');
        setBusy(true);
        try {
            const updated = await api<Me>('POST', '/auth/password', { currentPassword: current, newPassword: next });
            setCurrent('');
            setNext('');
            setConfirm('');
            setDone(true);
            onDone(updated);
        } catch (err) {
            if (err instanceof ApiError && err.result === UNAUTHORIZED)
                return onExpired();
            setError(errorText(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <form onSubmit={submit}>
            <h2>비밀번호 변경</h2>
            {forced && <p className="note">초기 비밀번호입니다. 바꾼 뒤에 사용할 수 있습니다.</p>}
            <input type="text" value={me.loginId} autoComplete="username" readOnly hidden />
            <label>현재 비밀번호<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" maxLength={128} required /></label>
            <label>새 비밀번호 (12~128자)<input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required /></label>
            <label>새 비밀번호 확인<input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" maxLength={128} required /></label>
            {error && <p className="error">{error}</p>}
            {done && <p className="note">바꿨습니다. 다른 곳에서 연 세션은 끝났습니다.</p>}
            <button disabled={busy}>변경</button>
        </form>
    );
}

function Shell({ me, path, go, setMe }: { me: Me; path: string; go: (to: string) => void; setMe: (me: Me | null) => void }) {
    const menu = MENU.filter((m) => me.role >= m.minRole);
    const current = menu.find((m) => path === m.path || path.startsWith(`${m.path}/`));

    // 처음 들어오거나 권한 밖 경로면 첫 메뉴로
    useEffect(() => {
        if (!current && path !== '/password')
            go(menu[0].path);
    }, [current, path]);

    const logout = async () => {
        try {
            await api('POST', '/auth/logout');
        } catch {
            // 세션이 이미 끝났어도 로그인 화면으로 간다
        }
        setMe(null);
    };

    return (
        <div className="shell">
            <header>
                <strong>Podium 운영</strong>
                <nav>
                    {menu.map((m) => (
                        <a key={m.path} href={m.path} className={m === current ? 'active' : undefined}
                            onClick={(e) => { e.preventDefault(); go(m.path); }}>{m.label}</a>
                    ))}
                </nav>
                <span className="who">
                    {me.name} ({me.loginId}, {ROLE_NAMES[me.role] ?? me.role})
                    <a href="/password" onClick={(e) => { e.preventDefault(); go('/password'); }}>비밀번호</a>
                    <button className="link" onClick={logout}>로그아웃</button>
                </span>
            </header>
            <main>
                {path === '/password'
                    ? <div className="card"><PasswordForm me={me} onDone={setMe} onExpired={() => setMe(null)} /></div>
                    : current?.path === '/rankings'
                        ? <Rankings me={me} path={path} go={go} onExpired={() => setMe(null)} />
                        : current?.path === '/review'
                            ? <Review me={me} path={path} go={go} onExpired={() => setMe(null)} />
                            : current?.path === '/exclusions'
                                ? <Exclusions me={me} path={path} go={go} onExpired={() => setMe(null)} />
                                : current?.path === '/accounts'
                                    ? <Accounts me={me} path={path} go={go} onExpired={() => setMe(null)} />
                                    : current?.path === '/audit' && <Audit key={location.search} me={me} path={path} go={go} onExpired={() => setMe(null)} />}
            </main>
        </div>
    );
}
