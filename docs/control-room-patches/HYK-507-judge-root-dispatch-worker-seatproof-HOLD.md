# HYK-507 패치 문서 (배달기 · 적용됨 12-09) — 좌석 증명 래퍼 함수(`Invoke-Seat…Gate`) 본문 안 두 곳(:604 · :640)

**상태: 적용됨(2026-12-09 08:57 KST · 아래 사실 값).** 이 문서의 두 단위(`:604` · `:640`)는 PR #402 병합(`40aa3d2` · 08:56) 직후 08:57:33 에 관제실 라이브 `dispatch-worker.ps1` 에 적용 도구로 적용됐다(바뀐 줄 2 · CRLF 유지). 라이브 sha256 `d3a4fb8e83bf28a19b623d33a8699dc239bcb8cfe2bc8d4bd1eb42919c6d65a5` → `eac252208cfbcc349076b4c729d377bf323f353d3b971ff60d88d0fdf4fc4d50` · LF 기준으로는 고정 사본 `68e9726ef5190a180f408210695806442ca17e8992604f97d0774969b1b654fa` 와 바이트가 같다 · 보관 = 관제실 `dispatch-worker.ps1.bak-20261209-HYK507-HOLD-pre` · 모양 검사기 `WRAPPER_CHANGED: NO` · 09:11 첫 라이브 배달(HYK-510 1R)이 `SEAT_PROOF: PROVEN/PROVEN` 으로 통과했고 HYK-507 은 같은 날 09:25 Done 으로 바뀌었다(책임자 판정 0925).

**옛 상태(12-08 까지):** ⛔HOLD — 적용하지 않는다. 이 문서의 두 단위는 «18곳» 중 2곳(`:604` ⭐1단계 판정 · `:640` 2단계)이지만, **함수 본문 지문이 먼저 갱신돼야** 적용할 수 있다. 책임자 판정 «18곳 전부» 를 지키려고 단위는 여기에 완성해 두고, **적용 가능 조건이 채워질 때까지 ORCH 는 이 문서를 적용 도구에 넣지 않는다.**

**지문 정본 갱신 = PR #402(HYK-507-canonical-fp-2) · 병합 `40aa3d2` · 적용은 그 병합 뒤 08:57 에 끝났다.**

## 1. 왜 보류인가 (이 라운드가 합성 사본으로 실측한 값)

- `seat-proof-wrapper-shape.mjs` 는 배달기의 좌석 증명 래퍼 함수(`Invoke-Seat…Gate`) **본문 전체**를 CRLF→LF 만 정규화해 SHA-256 으로 떠서 `scripts/check/seat-proof-wrapper-canonical.json` 의 `sha256`(`910dfbcd0527f74b29b508981bfcd982afbc67153da86abb02043b036f007156`)과 대조한다.
- `:604`(`$gateCliPath = Join-Path $Worktree …`)와 `:640`(모달 검사기 호출)은 **그 함수 본문 안**이다. 고정 사본에 `:604` 만 바꿔 넣고 검사기를 돌린 결과(2026-12-01 · 합성 사본 · 라이브 무접촉): `expected sha256=910dfbcd…7156 actual sha256=f82e7842…3cb5` → **`WRAPPER_CHANGED: YES reason=CANONICAL_MISMATCH`**. 같은 사본에 다른 사이트(:307 · :328 · :379 · :384 · :435)만 바꾼 쪽은 **`WRAPPER_CHANGED: NO`** · `dispatch-arg-contract: ALL_OK`.
- 즉 이 두 단위를 적용하면 **모든 배달이 `WRAPPER_SHAPE_REJECTED` 로 거부된다**(검사기 자신이 master 판본이면 master 의 정본 지문과 대조되기 때문이다).
- 지문 정본 갱신(`seat-proof-wrapper-canonical.json`) + 그 정본을 못 박는 기존 시험은 **이 라운드의 변경 허용 범위 밖**이다(변경 허용 = 가드 모듈 · 패치 문서 · 고정 사본 · 새 시험 · 인벤토리 · known-gaps). 검토 없이 지문만 바꿔 통과시키는 것은 그 검사기의 존재 이유를 무력화한다(정본 `changeProcedure` 3) — 그래서 고치지 않고 멈춘다.
- 지문을 안 건드리는 우회(함수를 새 이름으로 복제하고 호출부를 돌리기)는 **검사기를 죽은 코드에 묶어 둔 채 살아 있는 함수를 지문 밖에 두는** 약화다 — 채택하지 않았다.

## 2. 적용 가능 조건 (이 순서)

1. 새 라운드가 이 두 단위를 적용한 **함수 본문의 새 SHA-256**(아래 §4 값 · 이 라운드가 계산해 둠)으로 `seat-proof-wrapper-canonical.json` 을 갱신하고 그 정본을 못 박는 기존 시험을 같은 PR 에서 맞춘다(검토 라운드 필수 · 정본 `changeProcedure`).
2. 그 PR 이 병합되고 본체가 ff 된 **뒤에** 1단계 · 2단계 문서를 적용한다(검사기 `:362` 는 2단계에서 master 판본으로 돈다).
3. **그 뒤에** 이 문서를 적용한다 — 1단계 적용본 + 2단계 적용본 위에 앵커가 맞는다.

⛔순서를 어기면(지문 갱신 전에 이 문서를 먼저 적용) 모든 배달이 거부된다. 거부는 «조용한 통과» 가 아니라 시끄러운 실패라 안전 방향이지만 **그날 전 레인이 멈춘다.**

## 3. §패치 단위 (기계 추출 대상 · 2개)

### 3-1. 좌석 증명 게이트 CLI (원본 604행) — ⭐판정 · 1단계 단위(보류)

```control-room-patch-unit
id: hyk507-stage1-hold-dw-604-seat-proof-gate
mode: replace
@@ANCHOR@@
$gateCliPath = Join-Path $Worktree "scripts/relay/dispatch-worker-seat-proof-gate.mjs"
@@CONTENT@@
$gateCliPath = Get-JudgeCli "scripts/relay/dispatch-worker-seat-proof-gate.mjs"
@@END@@
```

### 3-2. 승인창 검사기 (원본 640행) — 2단계 단위(보류)

```control-room-patch-unit
id: hyk507-stage2-hold-dw-640-modal-check
mode: replace
@@ANCHOR@@
(Join-Path $Worktree "scripts/relay/dispatch-worker-modal-check.mjs")
@@CONTENT@@
(Get-JudgeCli "scripts/relay/dispatch-worker-modal-check.mjs")
@@END@@
```

## 4. 새 지문 값 (이 두 단위를 적용한 함수 본문 · 이 라운드가 합성으로 계산)

`64e900c56547bc5540177e030edc20b689d25583913e1e678687507b7c46f76e` — 계산 방법 = `seat-proof-wrapper-shape.mjs` 와 같은 추출(브레이스 깊이 카운팅 · CRLF→LF 정규화만)을 «1단계 + 2단계 + 이 문서» 적용본에 한 것. 시험(`hyk507-judge-root-patch.test.mjs` 의 HOLD 칸)이 이 값을 매번 다시 계산해 대조한다.

## 5. 정직 한계

- 이 문서의 단위는 **고정 사본에서만** 적용 검증됐다(18곳 전부 `$Worktree` 판정 경로 0 단언의 «완전 적용» 칸이 이 두 단위를 포함한다). 라이브 적용 검증은 위 §2 의 순서를 지킨 뒤의 몫이다.
- 1단계의 `⭐6곳`(= 책임자 판정 문면) 중 `:604` 가 여기 있으므로, **지문 갱신이 끝나기 전까지 «좌석 증명 게이트의 판정 코드»는 여전히 작업자 워크트리 판본이다** — 구멍 하나가 열려 있다(이 라운드가 닫지 못한 것 · 결과 파일 «설계와 다른 자리» 에 같은 말).
