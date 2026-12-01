# HYK-507 패치 문서 (배달기 · 1단계) — 판정 코드를 본체 클론 master 판본에서 부른다 + 판본 가드

**상태: PROPOSED.** 이 문서는 관제실 라이브 파일을 쓰지 않는다. 적용은 병합 뒤 ORCH 가 `control-room-patch-apply.mjs` 로 «사본 → 출력» 만 한다(원본 sha256 선기록 뒤 교체). 전체 그림 · 적용 순서 · 되돌리기 · 정직 한계는 개요 문서 `HYK-507-judge-root.md` 에 있다 — 이 문서는 **배달기 1단계 단위**만 싣는다.

**앵커를 자른 원본** = `D:\문서관리\하네스-관제실\dispatch-worker.ps1` · **원본 SHA-256 `68e4626c31183d1bccf63f5d7b4e4f68a440ee0adb2ec3dea71015ef0b602edb`**(2026-12-01 읽기 전용 · 줄끝 CRLF 909줄). 저장소 고정 사본(before) = `scripts/check/fixtures/control-room-dispatch-worker-2026-12-01-hyk507-judge-root-before.ps1.txt` — 저장소 규칙(`.gitattributes` `eol=lf`)에 따라 **LF 정규화본**이다(CR 제거 외 바이트 동일 · 개요 문서에 그 sha256). 앵커는 CRLF 원본에도 맞는다(적용 도구의 CRLF 재시도 · 시험이 CRLF 변환본으로도 적용해 확인).

**생성 명령**:

```
node scripts/check/control-room-patch-apply.mjs --doc docs/control-room-patches/HYK-507-judge-root-dispatch-worker-stage1.md --source scripts/check/fixtures/control-room-dispatch-worker-2026-12-01-hyk507-judge-root-before.ps1.txt --out scripts/check/fixtures/control-room-dispatch-worker-2026-12-01-hyk507-judge-root-stage1-applied.ps1.txt
```

## 1. 이 문서가 세우는 것

- **판정 자리 = 변수 1개**: `$JudgeRoot`(본체 클론 경로)는 이 문서의 가드 단위 한 곳에서만 정의한다. 작업자 워크트리(`$Worktree`)는 «자료 인자»(`--expect-repo-root` · `--harness-dir` · 태스크 경로 · `--worktree`)로만 남는다.
- **공용 도우미 `Get-JudgeCli`**: 판정 자리에 그 판정 파일이 없으면 `JUDGE_CLI_MISSING_IN_MASTER` 사유와 함께 **종료 11** — 가드 방식(기록만 · 막기)과 무관하다. `exit` 라서 호출부가 `try` 안이어도 삼켜지지 않는다.
- **판본 가드 호출 1개**: 배달 맨 앞(좌석 조회 전)에 `judge-root-guard.mjs check` 를 부른다. 기본 = 기록만(사유 줄 + 배달 계속 · 상태가 바뀔 때만 받는함 한 줄) · 막기 = 관제실 표지 `judge-root-enforce.json` 이 «JSON 객체 ∧ enabled 정확히 true» 일 때만(**이 라운드는 표지를 만들지 않는다 · 기본 꺼짐**). 가드가 막으면 종료 12.
- 1단계 판정 사이트 = `:307`(배달 허용 게이트) · `:328`(입장 · 상한) · `:336`(상한 값 JSON) · `:650`(좌석 역할 결속). `:604`(좌석 증명)는 아래 §3 의 이유로 보류 문서에 있다.

## 2. §패치 단위 (기계 추출 대상 · 5개)

### 2-1. 도우미 + 판본 가드 (원본 116~117행 바로 뒤)

```control-room-patch-unit
id: hyk507-stage1-dw-guard
mode: insert_after
@@ANCHOR@@
$target = Norm $Worktree
if ($target -eq "") { Write-Error "Worktree 경로가 비었습니다."; exit 2 }
@@CONTENT@@

# >>> HYK-507 judge-root (stage1) begin
# HYK-507 (책임자 판정 상신1622 답 · 2026-12-01): 판정 코드는 «배달받는 작업자 워크트리 판본» 이 아니라 «판정 자리 = 본체 클론 master 판본» 에서 부른다.
# 작업자가 자기 가지에서 판정 파일을 «항상 통과» 로 고쳐도 판정이 바뀌지 않게 하려는 것이다. 판정 자리는 이 변수 하나에서만 정의한다.
# 작업자 워크트리($Worktree)는 «자료 인자»(--expect-repo-root · --harness-dir · 태스크 경로 · --worktree)로만 넘긴다.
# 되돌리기 = 이 스크립트의 적용 전 사본(sha256 은 패치 문서)을 제자리로 복사 1줄. 표지 judge-root-enforce.json 은 이 패치가 만들지 않는다(막기 = 기본 꺼짐).
$JudgeRoot = 'C:\Users\Administrator\Documents\HARNESSENGINEERING'
$JudgeMarkerPath = Join-Path $PSScriptRoot 'judge-root-enforce.json'
$JudgeStatePath = Join-Path $PSScriptRoot 'watch\judge-root-guard-state.json'
$JudgeInboxDir = 'D:\문서관리\통역\받는함'
function Get-JudgeCli([string]$rel) {
  $p = Join-Path $JudgeRoot $rel
  if (-not (Test-Path -LiteralPath $p)) {
    Write-Host "JUDGE_CLI_MISSING_IN_MASTER: $p -- 판정 자리(본체 클론)에 이 판정 파일이 없다 · 방식과 무관한 거부(조용한 통과 0) · 고칠 일 = 그 파일을 넣은 PR 병합 + 본체 ff"
    exit 11
  }
  return $p
}
$judgeGuardCli = Get-JudgeCli 'scripts/check/judge-root-guard.mjs'
$judgeGuardOut = & node $judgeGuardCli check --judge-root $JudgeRoot --marker-path $JudgeMarkerPath --state-path $JudgeStatePath --inbox-dir $JudgeInboxDir 2>&1
$judgeGuardExit = $LASTEXITCODE
foreach ($line in @($judgeGuardOut)) { Write-Host "      $line" }
if ($judgeGuardExit -ne 0) {
  Write-Host "JUDGE_ROOT_REFUSED: 판정 자리(본체 클론)가 origin master 와 같지 않거나 더럽거나 원격을 확인할 수 없어 배달을 거부한다(judge-root-guard exit $judgeGuardExit · 막기 표지가 켜진 상태). 위 사유 줄을 보고 본체를 ff 한 뒤 재시도하라."
  exit 12
}
# <<< HYK-507 judge-root (stage1) end
@@END@@
```

### 2-2. 배달 허용 게이트 (원본 307행) — ⭐판정

```control-room-patch-unit
id: hyk507-stage1-dw-307-gate-decision
mode: replace
@@ANCHOR@@
$gateScript = Join-Path $Worktree "scripts/check/dispatch-gate-decision.mjs"
@@CONTENT@@
$gateScript = Get-JudgeCli "scripts/check/dispatch-gate-decision.mjs"
@@END@@
```

### 2-3. 원자 입장 CLI (원본 328행) — ⭐판정

```control-room-patch-unit
id: hyk507-stage1-dw-328-admission-cli
mode: replace
@@ANCHOR@@
$admissionCliPath = Join-Path $Worktree "scripts/supervisor/admission-cli.mjs"
@@CONTENT@@
$admissionCliPath = Get-JudgeCli "scripts/supervisor/admission-cli.mjs"
@@END@@
```

### 2-4. 동시 상한 값 JSON (원본 336행) — ⭐판정 입력

```control-room-patch-unit
id: hyk507-stage1-dw-336-concurrency-cap
mode: replace
@@ANCHOR@@
$capPath = Join-Path $Worktree "scripts/supervisor/concurrency-cap.json"
@@CONTENT@@
$capPath = Get-JudgeCli "scripts/supervisor/concurrency-cap.json"
@@END@@
```

### 2-5. 좌석 역할 결속 CLI (원본 650행) — ⭐판정 (HYK-402)

```control-room-patch-unit
id: hyk507-stage1-dw-650-seat-role-bind
mode: replace
@@ANCHOR@@
$seatBindCliPath = Join-Path $Worktree "scripts/relay/seat-role-bind-cli.mjs"
@@CONTENT@@
$seatBindCliPath = Get-JudgeCli "scripts/relay/seat-role-bind-cli.mjs"
@@END@@
```

## 3. 보류 단위가 왜 따로 있나 (한 줄)

`:604` 는 좌석 증명 래퍼 함수(`Invoke-Seat…Gate`) **본문 안**이고, 그 본문 전체를 `seat-proof-wrapper-canonical.json` 의 SHA-256 지문이 고정한다(`seat-proof-wrapper-shape.mjs`). 이 줄을 바꾸면 `WRAPPER_CHANGED: YES reason=CANONICAL_MISMATCH` 로 모든 배달이 거부된다(이 라운드가 합성 사본으로 실측). 지문 갱신은 이 라운드의 범위 밖이라 `:604` 와 `:640` 은 `HYK-507-judge-root-dispatch-worker-seatproof-HOLD.md` 에 «적용 보류» 로 있다.

## 4. 순서 · 되돌리기

- 이 문서 → (라이브 첫 배달 1건 실측) → 2단계 문서. 개요 문서 §적용 순서 참고. **이 문서보다 2단계를 먼저 적용하지 않는다**(2단계 단위는 `Get-JudgeCli` 를 부르는데 그 정의가 이 문서에 있다).
- 되돌리기: 적용 직전 원본을 관제실 아카이브에 sha256 `68e4626c…b602edb` 와 함께 보관 → 되돌리기 = 그 사본을 제자리로 복사 1줄.
