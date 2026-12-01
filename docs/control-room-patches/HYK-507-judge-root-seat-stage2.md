# HYK-507 패치 문서 (런처 · 2단계) — 훅 대조 · 엔진 프로필 · 기동 규칙 3곳을 본체 클론 master 판본으로

**상태: PROPOSED.** 이 문서는 관제실 라이브 파일을 쓰지 않는다. **런처 1단계 문서(`HYK-507-judge-root-seat-stage1.md`)를 먼저 적용하고 라이브 첫 배달 1건을 실측한 뒤에만** 적용한다 — 아래 단위는 1단계가 정의한 `Get-JudgeCli` 를 부른다(⛔역순 금지).

**앵커를 자른 원본** = `D:\문서관리\하네스-관제실\orca-worker-seat.ps1` · **원본 SHA-256 `6e69909429962d0953502db41c3ec584c61a1bb34667cd1492e091439810ebe9`** · 앵커 3곳은 1단계 단위의 앵커와 겹치지 않는다. 적용 원본 = 런처 1단계 적용본.

**생성 명령**:

```
node scripts/check/control-room-patch-apply.mjs --doc docs/control-room-patches/HYK-507-judge-root-seat-stage2.md --source scripts/check/fixtures/control-room-orca-worker-seat-2026-12-01-hyk507-judge-root-stage1-applied.ps1.txt --out scripts/check/fixtures/control-room-orca-worker-seat-2026-12-01-hyk507-judge-root-applied.ps1.txt
```

## 1. 단위 표 · 자기 위치 의존

| 원본 줄 | 부르는 판정 파일                             | 성격                           | 자기 위치 의존(패치 뒤에도 같은 뜻인가)                                                                                                                                                                                                        |
| ------- | -------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| :36     | `scripts/check/seat-preflight.mjs`           | 판정(훅 대조 · 좌석 기동 차단) | **`process.cwd()`** 가 목적이다(작업자 워크트리의 훅 상태) → **코드만 본체 판본 · cwd 는 그대로**(`Set-Location $Worktree` 가 위 35행에 있다). 경로를 `node (Get-JudgeCli …)` 로 넘기므로 cwd 는 바뀌지 않는다                                 |
| :42     | `scripts/check/engine-profile-cli.mjs`       | 판정(엔진 프로필)              | **등록부 JSON 을 CLI 옆에서 읽는다**(`engine-profile.mjs` · `import.meta.url`) → 등록부 출처가 «워크트리» 에서 «본체 master» 로 옮겨간다. 아래 :71~78 의 워크트리 blob ↔ `origin/master` blob 대조는 그대로 남아 있어 **더 느슨해지지 않는다** |
| :150    | `scripts/supervisor/worker-launch-rules.mjs` | 주입(기동 규칙 문면)           | 없음 · `--role` `--engine` 인자만                                                                                                                                                                                                              |

## 2. §패치 단위 (기계 추출 대상 · 3개)

### 2-1. 훅 대조 (원본 36행) — 판정 · cwd 는 그대로

```control-room-patch-unit
id: hyk507-stage2-seat-36-preflight
mode: replace
@@ANCHOR@@
node scripts/check/seat-preflight.mjs;
@@CONTENT@@
node (Get-JudgeCli "scripts/check/seat-preflight.mjs");
@@END@@
```

### 2-2. 엔진 프로필 CLI (원본 42행) — 판정

```control-room-patch-unit
id: hyk507-stage2-seat-42-engine-profile
mode: replace
@@ANCHOR@@
$profileCli = Join-Path $Worktree "scripts/check/engine-profile-cli.mjs"
@@CONTENT@@
$profileCli = Get-JudgeCli "scripts/check/engine-profile-cli.mjs"
@@END@@
```

### 2-3. 기동 규칙 블록 CLI (원본 150행) — 주입

```control-room-patch-unit
id: hyk507-stage2-seat-150-launch-rules
mode: replace
@@ANCHOR@@
$launchRulesCli = Join-Path $Worktree "scripts\supervisor\worker-launch-rules.mjs"
@@CONTENT@@
$launchRulesCli = Get-JudgeCli "scripts/supervisor/worker-launch-rules.mjs"
@@END@@
```

## 3. 의미가 바뀌는 곳 (정직하게)

- `:150` 은 원래 «파일이 없는 옛 워크트리 = 관제실 규칙만 싣고 좌석은 뜬다(멈춤 0)» 였다. 이 패치 뒤에는 **판정 자리에 파일이 없으면** 좌석이 뜨지 않는다(`exit 3`). 같은 이유(판정 자리 파일 부재 = 방식과 무관한 거부). 기존 `else`(옛 워크트리) 가지는 죽은 코드가 되지만 지우지 않는다(되돌리기 · diff 최소).
- `:42` 의 `ENGINE_PROFILE_CLI_MISSING` 분기와 `:36` 의 기존 처리도 같은 이유로 «도우미가 먼저 거부» 한다.
- 되돌리기: 적용 직전 원본(= 런처 1단계 적용본)을 아카이브에 sha256 과 함께 보관 → 사본을 제자리로 복사 1줄.
