# HYK-507 패치 문서 (런처 · 1단계) — 도우미 + 좌석 등록부 CLI(:175)를 본체 클론 master 판본으로

**상태: PROPOSED.** 이 문서는 관제실 라이브 파일을 쓰지 않는다. 적용은 병합 뒤 ORCH 가 «사본 → 출력» 만 한다. 전체 그림은 개요 문서 `HYK-507-judge-root.md`.

**앵커를 자른 원본** = `D:\문서관리\하네스-관제실\orca-worker-seat.ps1` · **원본 SHA-256 `6e69909429962d0953502db41c3ec584c61a1bb34667cd1492e091439810ebe9`**(2026-12-01 읽기 전용 · 줄끝 **LF** 217줄 · CR 0 · BOM 없음). 고정 사본(before) = `scripts/check/fixtures/control-room-orca-worker-seat-2026-12-01-hyk507-judge-root-before.ps1.txt`(원본과 바이트 동일).

**생성 명령**:

```
node scripts/check/control-room-patch-apply.mjs --doc docs/control-room-patches/HYK-507-judge-root-seat-stage1.md --source scripts/check/fixtures/control-room-orca-worker-seat-2026-12-01-hyk507-judge-root-before.ps1.txt --out scripts/check/fixtures/control-room-orca-worker-seat-2026-12-01-hyk507-judge-root-stage1-applied.ps1.txt
```

## 1. 이 문서가 세우는 것

- 런처의 `$JudgeRoot` 정의 1곳 + 도우미 `Get-JudgeCli`(런처 어휘로 `BLOCKED -- JUDGE_CLI_MISSING_IN_MASTER` + **종료 3** · 런처의 기존 «좌석을 띄우지 않는다» 종료코드와 같다). 판정 자리에 파일이 없으면 가드 방식과 무관하게 좌석을 띄우지 않는다.
- ⭐1단계 판정 사이트 = `:175` 좌석 등록부 CLI(`seat-origin-registry.mjs record`). 작업자 워크트리는 `--worktree $Worktree` 자료 인자로만 남는다.
- 런처는 판본 가드를 **직접 부르지 않는다**(가드는 배달기 맨 앞 1회 · 같은 판정 자리를 본다).

## 2. §패치 단위 (기계 추출 대상 · 2개)

### 2-1. `$JudgeRoot` 정의 + 도우미 (원본 35행 `Set-Location $Worktree` 바로 뒤)

```control-room-patch-unit
id: hyk507-stage1-seat-helper
mode: insert_after
@@ANCHOR@@
Set-Location $Worktree
@@CONTENT@@

# >>> HYK-507 judge-root (stage1) begin
# HYK-507 (책임자 판정 상신1622 답 · 2026-12-01): 판정 코드는 «배달받는 작업자 워크트리 판본» 이 아니라 «판정 자리 = 본체 클론 master 판본» 에서 부른다.
# 작업자 워크트리($Worktree)는 «자료 인자»(cwd · --worktree)로만 남는다. 판정 자리는 이 변수 하나에서만 정의한다(배달기도 같은 값을 쓴다).
# 되돌리기 = 이 스크립트의 적용 전 사본(sha256 은 패치 문서)을 제자리로 복사 1줄.
$JudgeRoot = 'C:\Users\Administrator\Documents\HARNESSENGINEERING'
function Get-JudgeCli([string]$rel) {
  $p = Join-Path $JudgeRoot $rel
  if (-not (Test-Path -LiteralPath $p)) {
    Write-Host "[$Role seat] BLOCKED -- JUDGE_CLI_MISSING_IN_MASTER ($p) -- 판정 자리(본체 클론)에 이 판정 파일이 없습니다 · 방식과 무관한 거부(조용한 통과 0) · 고칠 일 = 그 파일을 넣은 PR 병합 + 본체 ff. 좌석을 띄우지 않습니다."
    exit 3
  }
  return $p
}
# <<< HYK-507 judge-root (stage1) end
@@END@@
```

### 2-2. 좌석 등록부 CLI (원본 175행) — ⭐기록

```control-room-patch-unit
id: hyk507-stage1-seat-175-origin-registry
mode: replace
@@ANCHOR@@
$seatRegistryCliPath = Join-Path $Worktree "scripts\check\seat-origin-registry.mjs"
@@CONTENT@@
$seatRegistryCliPath = Get-JudgeCli "scripts/check/seat-origin-registry.mjs"
@@END@@
```

## 3. 의미가 바뀌는 곳 (정직하게)

- `:175` 는 원래 «best-effort — 등록 실패는 좌석 기동을 막지 않는다(HYK-464)» 였다. 이 패치 뒤에는 **판정 자리에 CLI 파일이 없으면** 좌석이 뜨지 않는다(`exit 3`). 판정 자리 파일 부재는 «등록 실패» 가 아니라 «판정 자리 이상» 이라 가드 방식과 무관한 거부로 통일했다(책임자 판정 2-4). CLI 가 있는데 실행이 실패하는 경우는 종전대로 best-effort 다.
- 되돌리기: 적용 직전 원본을 아카이브에 sha256 과 함께 보관 → 사본을 제자리로 복사 1줄.
