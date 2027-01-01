# 보안 (Security)

의존성 취약점은 `npm audit`과 Dependabot으로 점검하고, 의존성 갱신 PR은 CI(회귀 테스트)로 확인한 뒤 머지한다. 대부분은 고쳐진 버전으로 올리고, 아래 항목만 이유가 있어 조치하지 않았다.

## 조치하지 않은 알려진 취약점

### glob (@fastify/static, @fastify/swagger-ui 전이 의존성)

- **내용**: glob의 제외 옵션(`ignore`, `includeChildMatches`, `childrenIgnored`)이 일부 경우에 제대로 적용되지 않는 문제 4건이다. [GHSA-c2rc-mfgr-7g6v](https://github.com/advisories/GHSA-c2rc-mfgr-7g6v), [GHSA-hp5p-9wvv-f553](https://github.com/advisories/GHSA-hp5p-9wvv-f553), [GHSA-ph72-6qx5-m2gq](https://github.com/advisories/GHSA-ph72-6qx5-m2gq)는 Moderate, [GHSA-w4g8-mp59-hhc3](https://github.com/advisories/GHSA-w4g8-mp59-hhc3)은 Low다. `npm audit`은 glob, @fastify/static, @fastify/swagger-ui를 각각 세어 3건으로 표시한다.
- **도달 불가능 이유**: @fastify/static은 `wildcard: false`일 때 서버 기동 중에 한 번, 고정된 패턴(`**/**`)으로 폴더의 파일 목록을 만드는 데만 glob을 쓴다. Podium은 `src/admin.ts`에서 직접 빌드한 `dist/web` 폴더만 넘기고 제외 옵션(`globIgnore`)을 쓰지 않는다. 요청 값은 패턴에 들어가지 않는다. Swagger 화면(API 문서를 켰을 때만 등록)은 패키지에 든 자기 정적 폴더만 내보내고, `wildcard` 기본값으로 등록해 glob을 부르지 않는다.
- **수정 불가 이유**: 4건이 모두 고쳐진 버전은 glob 15.0.14부터인데, 최신 @fastify/static 11.0.0이 glob `^14`를 요구한다(@fastify/swagger-ui가 따로 쓰는 @fastify/static 10.1.12도 같다). `npm audit fix --force`는 @fastify/static을 7.0.4로 내리는 메이저 변경이다. `overrides`로 glob 15를 강제하면 @fastify/static이 지원한다고 밝힌 범위를 벗어난다.
- **재검토 시점**: @fastify/static이 glob 15.0.14 이상을 허용하는 버전을 내면 올리고 이 항목을 지운다. 제외 옵션을 쓰게 되거나 외부 입력이 패턴에 들어가게 되면 바로 다시 판단한다.
