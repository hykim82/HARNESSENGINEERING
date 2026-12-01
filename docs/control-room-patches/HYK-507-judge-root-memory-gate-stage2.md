# HYK-507 패치 문서 (메모리 게이트 · 2단계) — 주간 사용량 CLI(:267) 기본값을 본체 클론 master 판본으로

**상태: PROPOSED.** 이 문서는 관제실 라이브 파일을 쓰지 않는다. 2단계(라이브 첫 배달 1건 실측 뒤)에 적용한다. 메모리 게이트는 배달기 · 런처와 **독립 스크립트**라 `$JudgeRoot` 를 이 문서 안에서 따로 정의한다(같은 값 · 1곳).

**앵커를 자른 원본** = `D:\문서관리\하네스-관제실\memory-gate.ps1` · **원본 SHA-256 `3611201b8176d621681068b8bd97cb3c0796fa40cc98ab8cc88a2aa3fc9cc48c`**(2026-12-01 읽기 전용 · 줄끝 **LF** 323줄 · CR 0). 고정 사본(before) = `scripts/check/fixtures/control-room-memory-gate-2026-12-01-hyk507-judge-root-before.ps1.txt`(원본과 바이트 동일).

**생성 명령**:

```
node scripts/check/control-room-patch-apply.mjs --doc docs/control-room-patches/HYK-507-judge-root-memory-gate-stage2.md --source scripts/check/fixtures/control-room-memory-gate-2026-12-01-hyk507-judge-root-before.ps1.txt --out scripts/check/fixtures/control-room-memory-gate-2026-12-01-hyk507-judge-root-applied.ps1.txt
```

## 1. 무엇을 하나

`:267` 의 `-UsageCli` 기본값(= 인자를 안 줬을 때)이 `Join-Path $Worktree …` 였다. 이것을 판정 자리(본체 클론)의 같은 CLI 로 바꾼다. **`-UsageCli` 로 경로를 명시하면 그 값이 그대로 이긴다**(종전과 같다 · 지금 게이트 틀은 `-UsageCli` 로 본체 판본을 넘기고 있다). 판정 자리 기본값에 파일이 없을 때는 **방식과 무관하게 거부**한다: 이 게이트의 거부 어휘대로 `CLOSED_JUDGE_CLI_MISSING_IN_MASTER`(상태 파일 `status=closed` · 좌석을 열지 않는다).

## 2. §패치 단위 (기계 추출 대상 · 2개)

### 2-1. `$JudgeRoot` 정의 (원본 40행 `$OUT = $LogPath` 바로 뒤)

```control-room-patch-unit
id: hyk507-stage2-mg-judgeroot
mode: insert_after
@@ANCHOR@@
$OUT = $LogPath
@@CONTENT@@

# HYK-507 (책임자 판정 상신1622 답 · 2026-12-01): 판정 코드는 «배달받는 작업자 워크트리 판본» 이 아니라 «판정 자리 = 본체 클론 master 판본» 에서 부른다. 판정 자리 = 이 변수 하나.
$JudgeRoot = 'C:\Users\Administrator\Documents\HARNESSENGINEERING'
@@END@@
```

### 2-2. 주간 사용량 CLI 기본값 (원본 267행) — 판정(wk)

```control-room-patch-unit
id: hyk507-stage2-mg-267-usage-cli
mode: replace
@@ANCHOR@@
  $wkCli = if ($UsageCli) { $UsageCli } else { Join-Path $Worktree 'scripts/supervisor/usage-snapshot-read-cli.mjs' }
@@CONTENT@@
  $wkCli = if ($UsageCli) { $UsageCli } else { Join-Path $JudgeRoot 'scripts/supervisor/usage-snapshot-read-cli.mjs' }
  if ((-not $UsageCli) -and -not (Test-Path -LiteralPath $wkCli)) { Finish "CLOSED_JUDGE_CLI_MISSING_IN_MASTER ($wkCli) -- 판정 자리(본체 클론)에 주간 사용량 판정 파일이 없다 · 방식과 무관한 거부(조용한 통과 0) · no seat launched" 'closed' $min }
@@END@@
```

## 3. 의미가 바뀌는 곳 (정직하게 · ⚠️판단 칸)

- 종전 `:268` 은 «CLI 없음 → `throw` → `catch` → `WK-GATE UNOBSERVED (fail-open)` 로 좌석을 연다» 였다(HYK-406 판정 #20261119-1406 · OBSERVER · fail-open). 이 패치 뒤에는 **판정 자리 기본값의 «파일 부재»만** fail-closed(`CLOSED_JUDGE_CLI_MISSING_IN_MASTER`)로 바뀐다 — 책임자 판정 2-4 «본체에 그 판정 파일이 없을 때의 거부는 가드 방식과 무관한 거부» 를 그대로 옮긴 것이다. **CLI 가 있는데 읽지 못하는 경우(실행 실패 · 시간 초과 · JSON 깨짐 · 낡음)는 종전과 같이 fail-open 이다.**
- 이 칸이 판정 문면에서 갈리는 지점이다(fail-open 판정 vs 거부 판정). **책임자 확인 대상**으로 결과 파일 «설계와 다른 자리» 에 올린다. 되돌리기 쉬운 쪽(`Finish` 한 줄 삭제)으로 지었다.
- 되돌리기: 적용 직전 원본을 아카이브에 sha256 과 함께 보관 → 사본을 제자리로 복사 1줄.
