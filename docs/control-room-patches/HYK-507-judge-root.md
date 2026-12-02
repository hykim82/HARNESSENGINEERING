# HYK-507 패치 개요 — 관제실이 부르는 판정 코드 18곳을 «본체 클론 master 판본»으로 + 판본 가드

**상태: PROPOSED.** 책임자 판정 상신 1622 답(B-9 · 가 방식)의 저장소 쪽 산출물이다. **이 문서와 이어지는 패치 문서는 관제실 라이브 파일을 쓰지 않는다.** 적용은 병합 뒤 ORCH 가 `control-room-patch-apply.mjs` 로 «사본 → 출력» 만 한다(원본 sha256 선기록 뒤 교체). 이 문서는 **적용 단위 문서가 아니다**(`control-room-patch-unit` 펜스 0개).

## 1. 문제 한 줄

배달기 · 런처 · 메모리 게이트는 지금 **배달받는 작업자 워크트리의 판정 코드**(`scripts/…`)를 불러 배달 여부를 정한다. 작업자가 자기 가지에서 판정 파일 중 하나를 «항상 통과» 로 고치면 그 가지의 다음 배달(검토 포함) 판정이 조용히 바뀐다 — 북극성 잔여 거리 «판정받는 가지의 코드가 그 판정을 내린다». 이 패치는 **채점표를 꺼내 오는 자리**를 본체 클론(`C:\Users\Administrator\Documents\HARNESSENGINEERING`)으로 옮긴다. 새로 막는 장치가 아니다.

## 2. 문서 구성 (스크립트별 · 단계별)

| 문서                                                   | 대상                 | 단위                                                | 상태                        |
| ------------------------------------------------------ | -------------------- | --------------------------------------------------- | --------------------------- |
| `HYK-507-judge-root-dispatch-worker-stage1.md`         | dispatch-worker.ps1  | 가드 + 판정 4곳(:307 · :328 · :336 · :650)          | 적용 대상(1단계)            |
| `HYK-507-judge-root-seat-stage1.md`                    | orca-worker-seat.ps1 | 도우미 + 1곳(:175)                                  | 적용 대상(1단계)            |
| `HYK-507-judge-root-dispatch-worker-stage2.md`         | dispatch-worker.ps1  | 7곳(:183 · :292 · :362 · :379 · :384 · :435 · :548) | 적용 대상(2단계)            |
| `HYK-507-judge-root-seat-stage2.md`                    | orca-worker-seat.ps1 | 3곳(:36 · :42 · :150)                               | 적용 대상(2단계)            |
| `HYK-507-judge-root-memory-gate-stage2.md`             | memory-gate.ps1      | 정의 + 1곳(:267)                                    | 적용 대상(2단계)            |
| `HYK-507-judge-root-dispatch-worker-seatproof-HOLD.md` | dispatch-worker.ps1  | 2곳(:604 · :640)                                    | ⛔**HOLD — 지문 갱신 선행** |

문서를 «스크립트 × 단계» 로 쪼갠 이유: 적용 도구는 문서 한 개를 통째로 적용하고 단위 선택(필터)이 없다. 1단계만 먼저 적용해야 하므로(판정 1-2) 단계별 문서가 필요하다. 모든 단위의 `id` 에는 `stage1` 또는 `stage2` 가 들어 있다(시험이 고정).

## 3. 18곳 단위 표 (판정 1단계 = ⭐ 6곳 + 가드 · 2단계 = 12곳)

| #   | 스크립트:줄          | 판정 파일                           | 단계  | 문서        | 성격        |
| --- | -------------------- | ----------------------------------- | ----- | ----------- | ----------- |
| 1   | dispatch-worker :183 | seat-engine-detect.mjs              | 2     | dw-stage2   | 관측        |
| 2   | :292                 | dispatch-arg-contract.mjs           | 2     | dw-stage2   | 판정        |
| 3   | :307                 | dispatch-gate-decision.mjs          | **1** | dw-stage1   | ⭐판정      |
| 4   | :328                 | admission-cli.mjs                   | **1** | dw-stage1   | ⭐판정      |
| 5   | :336                 | concurrency-cap.json                | **1** | dw-stage1   | ⭐판정 입력 |
| 6   | :362                 | seat-proof-wrapper-shape.mjs        | 2     | dw-stage2   | 판정        |
| 7   | :379                 | dispatch-receipt-cli.mjs            | 2     | dw-stage2   | 기록        |
| 8   | :384                 | hyk400-receiver-guard.mjs           | 2     | dw-stage2   | 판정        |
| 9   | :435                 | dispatch-start-confirm-cli.mjs      | 2     | dw-stage2   | 관측        |
| 10  | :548                 | derive-claude-project-dir-cli.mjs   | 2     | dw-stage2   | 관측        |
| 11  | :604                 | dispatch-worker-seat-proof-gate.mjs | **1** | **HOLD**    | ⭐판정      |
| 12  | :640                 | dispatch-worker-modal-check.mjs     | 2     | **HOLD**    | 판정        |
| 13  | :650                 | seat-role-bind-cli.mjs              | **1** | dw-stage1   | ⭐판정      |
| 14  | orca-worker-seat :36 | seat-preflight.mjs                  | 2     | seat-stage2 | 판정        |
| 15  | :42                  | engine-profile-cli.mjs              | 2     | seat-stage2 | 판정        |
| 16  | :150                 | worker-launch-rules.mjs             | 2     | seat-stage2 | 주입        |
| 17  | :175                 | seat-origin-registry.mjs            | **1** | seat-stage1 | ⭐기록      |
| 18  | memory-gate :267     | usage-snapshot-read-cli.mjs         | 2     | mg-stage2   | 판정(wk)    |

설계 정본(`2026-12-01-하네스-HYK507-판정코드-본체판본-패치설계.md` 1절)의 줄 번호와 이 라운드가 라이브 원본에서 다시 읽은 줄 번호는 **18곳 전부 일치**했다(표로 다른 곳 0).

## 4. 판본 가드 — 상태 × 방식 → 행동

`scripts/check/judge-root-guard.mjs`(순수 판정 함수 + 얇은 CLI). 입력 = 판정 자리 HEAD · origin master 조회 결과(값 또는 실패) · 판정 자리 `scripts/` porcelain 줄 수 · 표지 내용 · 직전 상태 → 출력 = 얼린 `{ state, mode, action, reason, stateChanged }`.

| state              | 뜻                                                                    | 기록만(기본)                   | 막기(표지 켜짐) |
| ------------------ | --------------------------------------------------------------------- | ------------------------------ | --------------- |
| OK                 | HEAD == origin master ∧ scripts/ 깨끗                                 | PROCEED                        | PROCEED         |
| BEHIND_OR_DIVERGED | HEAD ≠ origin master(또는 HEAD 를 못 읽음)                            | PROCEED_WITH_REASON(사유 줄 1) | REFUSE          |
| DIRTY              | 본체 `scripts/` porcelain > 0(또는 못 셈)                             | PROCEED_WITH_REASON            | REFUSE          |
| REMOTE_UNREACHABLE | `git ls-remote origin refs/heads/master` 실패 · 시간 초과 · 결과 없음 | PROCEED_WITH_REASON            | REFUSE          |

- **로컬 ref 대체 0**: 원격을 못 보면 `refs/remotes/origin/master`(아무도 갱신하지 않아 낡은 값)로 «OK» 를 만들지 않는다 — 기록만이면 사유 줄 후 진행 · 막기면 거부(판정 3).
- **표지** = 관제실 파일 하나(`judge-root-enforce.json`). 켜짐 = **JSON 객체 ∧ `enabled` 가 정확히 불리언 `true`**. 없음 · 빈 파일 · 깨진 JSON · 배열 · 문자열 · 숫자 · `enabled` 키 없음 · `"true"` · `1` · `false` 는 전부 꺼짐(사유 토큰이 경우마다 다름). **이 라운드는 표지를 만들지 않는다 · 막기는 기본 꺼짐.** 켜기 = 한용 명시 예 뒤 ORCH(질문 대기열 3번 «402 S3 켜기» 에 묶음).
- **받는함 한 줄은 상태가 바뀌는 순간에만**(`stateChanged`): 직전 상태 파일(관제실 `watch\judge-root-guard-state.json`)과 달라질 때. 이상 → 정상 복구도 한 줄. 같은 이상이 이어지는 회차는 사유 줄은 나와도 받는함은 안 는다. 처음(직전 없음)의 정상은 조용하다.
- **JUDGE_CLI_MISSING_IN_MASTER**: 판정 자리에 판정 파일이 아예 없으면 **가드 방식과 무관하게** 거부(배달기 종료 11 · 런처 종료 3 · 메모리 게이트 `CLOSED_…`). PowerShell 도우미 `Get-JudgeCli` 가 호출 직전에 건다 — `exit` 라서 호출부의 `try` 가 삼키지 못한다.
- 가드가 막으면 배달기 종료 12.

## 5. 적용 순서 (병합 뒤 · ORCH · 판정 1-2)

1. 본체 클론 ff(병합 뒤 본체가 origin master 와 같아야 가드와 도우미가 판정 자리에서 파일을 찾는다).
2. **1단계**: `dispatch-worker-stage1` → `seat-stage1`(각각 «원본 sha256 선기록 → 사본 → 출력 → 교체»). 라이브 첫 배달 1건 실측.
3. 이상 없으면 **2단계**: `dispatch-worker-stage2` → `seat-stage2` → `memory-gate-stage2`(새 병합 요청 없음 · 사후 보고).
4. ⛔`seatproof-HOLD` 는 **지문 갱신 라운드가 끝난 뒤에만**(그 문서 §2).
5. 402 S3 착수는 1단계 적용 + 라이브 실측 뒤(판정 5).

## 6. 고정 사본 · 지문

| 사본                                                                       | 뜻                                                                                                 | SHA-256                                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `control-room-dispatch-worker-2026-12-01-hyk507-judge-root-before.ps1.txt` | 원본 LF 정규화본(원본 CRLF sha `68e4626c31183d1bccf63f5d7b4e4f68a440ee0adb2ec3dea71015ef0b602edb`) | `15d4f3cc365fe5b90d72f871e4fc1a463d0e19dc5cf48030dccaa849871f1f0c` |
| `…-dispatch-worker-…-stage1-applied.ps1.txt`                               | 도구 출력(1단계)                                                                                   | `7e8b71d9d154e80b740a3bfcce796de9dc935c481f83c1c741ac2b33969a0b43` |
| `…-dispatch-worker-…-applied.ps1.txt`                                      | 도구 출력(1+2단계 · HOLD 제외)                                                                     | `c3963e10126648d7a56295f96a8c10a77abdfa2624f8bf580bfb259170c287b0` |
| `…-orca-worker-seat-…-before.ps1.txt`                                      | 원본 바이트 동일(LF)                                                                               | `6e69909429962d0953502db41c3ec584c61a1bb34667cd1492e091439810ebe9` |
| `…-orca-worker-seat-…-stage1-applied.ps1.txt`                              | 도구 출력(1단계)                                                                                   | `4bca440f86a3c8a5dffd6c710853b55fddbaf3af743c86933983c07de9a406cd` |
| `…-orca-worker-seat-…-applied.ps1.txt`                                     | 도구 출력(1+2단계)                                                                                 | `b009f9eab4778f61e50455fde8e75765adb027b472008ce2fc23c235b46a76fc` |
| `…-memory-gate-…-before.ps1.txt`                                           | 원본 바이트 동일(LF)                                                                               | `3611201b8176d621681068b8bd97cb3c0796fa40cc98ab8cc88a2aa3fc9cc48c` |
| `…-memory-gate-…-applied.ps1.txt`                                          | 도구 출력(2단계)                                                                                   | `c4cd71f42f7f65a465bee5fb6f9f11a7d28eb841d4ba6b2e727214bbc4a21213` |

⚠️`.gitattributes` 는 이 라운드의 변경 허용 밖이라 건드리지 않았다. dispatch-worker 원본은 CRLF 라서 **고정 사본은 저장소 규칙(`* text=auto eol=lf`)대로 LF 로 저장**된다. 앵커가 CRLF 원본에도 맞는지는 시험이 CRLF 변환본으로 적용해 확인한다. 라이브 적용 때 ORCH 는 **원본 sha256 `68e4626c…b602edb` 와 현재 라이브 sha256 의 일치**를 먼저 본다(다르면 누가 고친 것 · 멈춘다).

## 7. 되돌리기

적용 직전 원본 3파일을 관제실 아카이브에 sha256 과 함께 보관 → 되돌리기 = 그 사본을 제자리로 복사 1줄(파일별). 표지 파일은 이 패치가 만들지 않으므로 지울 것이 없다. 가드 상태 파일(`watch\judge-root-guard-state.json`)은 런타임 산출물이라 지워도 다음 회차가 «직전 없음» 으로 시작할 뿐이다.

## 8. 정직 한계 (판정 2-5 + 이 라운드가 찾은 것 · ⛔줄이지 마라)

- **본체 클론도 같은 계정이라 쓸 수 있다**: 작업자가 본체 클론을 고칠 수 있다 — 벽이 아니라 «일부러 해야 하고(본체 porcelain 가드에 걸림 · 커밋하면 HEAD ≠ origin master 가드에 걸림) 흔적이 남는» 수준이다.
- **가드가 기록만인 동안은 본체가 뒤처지거나 더러워도 배달이 나간다**(드러날 뿐 — 사유 줄 + 받는함 한 줄). 막기는 표지가 켜질 때만이다.
- **표지는 ORCH 도 쓸 수 있는 파일이다**: 표지로 막기를 끄고 켤 수 있는 주체가 판정 코드를 고치는 주체와 겹칠 수 있다(앵커 아님 · 관측).
- **18곳 중 2곳(:604 · :640)은 이 라운드에서 적용 가능하게 하지 못했다**: 좌석 증명 래퍼 함수(`Invoke-Seat…Gate`) 본문 지문(`seat-proof-wrapper-canonical.json`)이 그 줄을 고정한다 → `HYK-507-judge-root-dispatch-worker-seatproof-HOLD.md`. 지문 갱신 라운드 전까지 **좌석 증명 게이트는 여전히 작업자 판본이 판정한다**.
- **판정 자리 파일 부재 = 거부로 통일하면서 의미가 바뀌는 곳 3개**: 런처 `:175`(best-effort 였음) · 런처 `:150`(옛 워크트리 = 규칙만 싣고 기동이었음) · 메모리 게이트 `:267`(fail-open 이었음). 각 문서 «의미가 바뀌는 곳» 에 있다 — 마지막은 책임자 확인 칸.
- 가드는 «본체 = origin master» 까지만 보증한다 — origin master 자체가 옳은지는 검토 · 병합 축의 몫이다. Linux CI 의 pwsh 에서의 동작은 못 쟀다(시험은 pwsh 가 없으면 이유를 적고 건너뛴다 — 정적 단언은 항상 돈다).
- 가드 CLI 자체가 예외로 죽으면(종료 3) 배달기는 거부한다(fail-closed) — 기록만 기본이라는 약속과 어긋나는 유일한 칸이며, I/O 는 전부 개별 try 로 감싸 «정해진 입력값» 으로 접기 때문에 그 길은 닫혀 있다고 믿지만 **못 잰 길이 남아 있을 수 있다**.
