# HYK-507 패치 문서 (배달기 · 2단계) — 나머지 판정 · 관측 · 기록 호출 7곳을 본체 클론 master 판본으로

**상태: PROPOSED.** 이 문서는 관제실 라이브 파일을 쓰지 않는다. **1단계 문서(`HYK-507-judge-root-dispatch-worker-stage1.md`)를 먼저 적용하고 라이브 첫 배달 1건을 실측한 뒤에만** 적용한다 — 아래 단위는 1단계가 정의한 `Get-JudgeCli` 를 부른다(⛔역순 금지). 새 병합 요청은 없다(같은 PR 에 실려 있고 적용만 나눈다 · 사후 보고).

**앵커를 자른 원본** = `D:\문서관리\하네스-관제실\dispatch-worker.ps1` · **원본 SHA-256 `68e4626c31183d1bccf63f5d7b4e4f68a440ee0adb2ec3dea71015ef0b602edb`** · 앵커 7곳은 전부 **1단계 단위의 앵커와 겹치지 않는다**(원본 줄 기준 · 그래서 1단계 적용본 위에 그대로 맞는다). 적용 원본 = 1단계 적용본(`…-hyk507-judge-root-stage1-applied.ps1.txt`).

**생성 명령**:

```
node scripts/check/control-room-patch-apply.mjs --doc docs/control-room-patches/HYK-507-judge-root-dispatch-worker-stage2.md --source scripts/check/fixtures/control-room-dispatch-worker-2026-12-01-hyk507-judge-root-stage1-applied.ps1.txt --out scripts/check/fixtures/control-room-dispatch-worker-2026-12-01-hyk507-judge-root-applied.ps1.txt
```

## 1. 단위 표 (원본 줄 · 부르는 것 · 성격)

| 원본 줄     | 부르는 판정 파일                                       | 성격            | 자기 위치 의존(패치 뒤에도 같은 뜻인가)                                                                                                       |
| ----------- | ------------------------------------------------------ | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| :183        | `scripts/check/seat-engine-detect.mjs`                 | 관측(엔진 선별) | 없음 · 인자 파일만 읽는다                                                                                                                     |
| :292        | `scripts/check/dispatch-arg-contract.mjs`              | 판정(인자 계약) | 없음 · `--script $PSCommandPath`(관제실 원문)만 읽는다                                                                                        |
| :362        | `scripts/check/seat-proof-wrapper-shape.mjs`           | 판정(래퍼 모양) | **정본 JSON 을 자기 옆에서 읽는다**(`import.meta.url`) → 정본도 master 것이 된다 = 원하는 동작                                                |
| :379        | `scripts/relay/dispatch-receipt-cli.mjs`               | 기록(영수증)    | 없음 · `--harness-dir`(작업자 `.harness`)은 자료 인자로 그대로                                                                                |
| :384        | `scripts/check/hyk400-receiver-guard.mjs`              | 판정(수신 가드) | **탐침 실행기를 자기 옆에서 부른다**(`import.meta.url`) → master 판본 · `--worktree` 는 자료(여전히 작업자 워크트리의 영수증 CLI 능력을 본다) |
| :435        | `scripts/supervisor/dispatch-start-confirm-cli.mjs`    | 관측(착수 확인) | 없음 · `--repo-root`(작업자) 자료 인자                                                                                                        |
| :548        | `scripts/supervisor/derive-claude-project-dir-cli.mjs` | 관측(폴더 이름) | 없음 · 위치 인자 `$Worktree` 는 자료                                                                                                          |
| :604 · :640 | (보류 문서)                                            | —               | `HYK-507-judge-root-dispatch-worker-seatproof-HOLD.md`                                                                                        |

## 2. §패치 단위 (기계 추출 대상 · 7개)

### 2-1. 좌석 엔진 실측 CLI (원본 183행)

```control-room-patch-unit
id: hyk507-stage2-dw-183-engine-detect
mode: replace
@@ANCHOR@@
$engineDetectCliPath = Join-Path $Worktree "scripts/check/seat-engine-detect.mjs"
@@CONTENT@@
$engineDetectCliPath = Get-JudgeCli "scripts/check/seat-engine-detect.mjs"
@@END@@
```

### 2-2. 인자 계약 검사기 (원본 292행)

```control-room-patch-unit
id: hyk507-stage2-dw-292-arg-contract
mode: replace
@@ANCHOR@@
$argContractCliPath = Join-Path $Worktree "scripts/check/dispatch-arg-contract.mjs"
@@CONTENT@@
$argContractCliPath = Get-JudgeCli "scripts/check/dispatch-arg-contract.mjs"
@@END@@
```

### 2-3. 래퍼 모양 검사기 (원본 362행)

```control-room-patch-unit
id: hyk507-stage2-dw-362-wrapper-shape
mode: replace
@@ANCHOR@@
$wrapperShapeCliPath = Join-Path $Worktree "scripts/check/seat-proof-wrapper-shape.mjs"
@@CONTENT@@
$wrapperShapeCliPath = Get-JudgeCli "scripts/check/seat-proof-wrapper-shape.mjs"
@@END@@
```

### 2-4. 영수증 CLI (원본 379행)

```control-room-patch-unit
id: hyk507-stage2-dw-379-receipt-cli
mode: replace
@@ANCHOR@@
$receiptCliPath = Join-Path $Worktree "scripts/relay/dispatch-receipt-cli.mjs"
@@CONTENT@@
$receiptCliPath = Get-JudgeCli "scripts/relay/dispatch-receipt-cli.mjs"
@@END@@
```

### 2-5. 수신 가드 (원본 384행)

```control-room-patch-unit
id: hyk507-stage2-dw-384-receiver-guard
mode: replace
@@ANCHOR@@
$receiverGuardCliPath = Join-Path $Worktree "scripts/check/hyk400-receiver-guard.mjs"
@@CONTENT@@
$receiverGuardCliPath = Get-JudgeCli "scripts/check/hyk400-receiver-guard.mjs"
@@END@@
```

### 2-6. 착수 확인 CLI (원본 435행)

```control-room-patch-unit
id: hyk507-stage2-dw-435-start-confirm
mode: replace
@@ANCHOR@@
$confirmCli = Join-Path $Worktree "scripts\supervisor\dispatch-start-confirm-cli.mjs"
@@CONTENT@@
$confirmCli = Get-JudgeCli "scripts/supervisor/dispatch-start-confirm-cli.mjs"
@@END@@
```

### 2-7. 폴더 이름 유도 CLI (원본 548행)

```control-room-patch-unit
id: hyk507-stage2-dw-548-derive-project-dir
mode: replace
@@ANCHOR@@
$deriveCliPath = Join-Path $Worktree "scripts/supervisor/derive-claude-project-dir-cli.mjs"
@@CONTENT@@
$deriveCliPath = Get-JudgeCli "scripts/supervisor/derive-claude-project-dir-cli.mjs"
@@END@@
```

## 3. 주의 · 되돌리기

- 이 7곳 중 `:362` · `:292` 는 «배달기 자기 자신의 텍스트»를 검사하는 검사기다. 패치 뒤 배달기 텍스트(`Get-JudgeCli` 호출)에 대해서도 **`WRAPPER_CHANGED: NO` · `dispatch-arg-contract: ALL_OK`** 임을 이 라운드가 고정 사본으로 실측해 시험에 넣었다(`:604` 를 건드리지 않는 한).
- 되돌리기: 적용 직전 원본(= 1단계 적용본)을 아카이브에 sha256 과 함께 보관 → 사본을 제자리로 복사 1줄.
