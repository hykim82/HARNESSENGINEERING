# HYK-402 S3 — `dispatch-worker.ps1` 역할 결속 «표지 뒤 차단» 패치 문면 (기본 꺼짐)

## 적용 상태: ⛔**미적용(NOT APPLIED)** — 이 문서는 «칠 줄»을 적어 둘 뿐이다

이 문서는 S2 패치 문서(`HYK-402-seat-role-bind-s2.md`)가 **이미 라이브에 적용된 뒤**의 한 줄 블록이다(S2 = 기록만 · 라이브 영수증 `seat_bind_verdict` 87줄이 전부 `MATCH`/`ROLE_MATCH` — 2026-12-09 ORCH 실측). **이 저장소 라운드(`HYK-402-seat-bind-s3-2`)는 관제실 파일을 한 글자도 건드리지 않았다.** 적용은 **ORCH**(검토 뒤 · 적용 전 백업)이며, 적용 전에는 **살아 있는 배달이 하나도 바뀌지 않는다.**

⭐**적용해도 «표지»가 없으면 배달은 오늘과 똑같다.** 막기를 켜는 것은 관제실 표지 파일 하나이고, 그 파일은 **이 문서가 만들지 않는다**(켜는 질문은 별도 판정 — 판정 1620 2-2 · 한용 사전 고지).

## 편집 — S2 블록 바로 뒤, `[2/3]` 줄 바로 앞에 1블록 삽입

앵커(이 줄 **바로 앞**에 아래 블록을 넣는다 — 열 0 · 줄 전체가 이 문자열인 행. S2 블록의 마지막 `Write-Host` 줄이 바로 그 앞에 와 있는 자리다):

```powershell
Write-Host "[2/3] 배정 기록 생성 (dispatch)"
```

삽입 블록:

```powershell
# ── HYK-402 S3 (표지 뒤 차단 · 기본 꺼짐): 역할 결속이 MISMATCH 이고 관제실 표지 seat-role-bind-enforce.json 이 켜졌을 때만 배달 전에 멈춘다 ──
# 표지가 없거나 켜짐이 아니면 CLI 가 차단 필드(enforce_block)를 내지 않는다 -> 이 블록은 아무 일도 하지 않는다(배달 무변).
# UNDECIDABLE · ERROR · CLI 부재 · 시간 초과는 표지가 켜져도 막지 않는다(기록만 -- 위 S2 블록이 이미 기록했다).
# 종료 번호 13 은 이 문서 작성 시점의 «다음 빈 번호» 후보다 -- 적용 때 관제실 종료코드 번호 원장으로 확정한다.
$seatBindEnforceReason = ""
try { if ($seatBindObj) { $seatBindEnforceReason = [string]$seatBindObj.enforce_block } } catch { $seatBindEnforceReason = "" }
if ($seatBindEnforceReason) {
  Write-Host "SEAT_ROLE_BIND_REFUSED: 역할 결속 MISMATCH(reason=$seatBindEnforceReason) -- 이 워크트리 좌석의 등록 역할이 요청 역할($Role)과 어긋나고 막기 표지(seat-role-bind-enforce.json)가 켜진 상태라 배달을 거부한다. 이 워크트리의 에이전트 좌석을 역할대로 정리(한 워크트리에 에이전트 좌석 1개)한 뒤 재시도하라."
  exit 13
}
```

이 블록은 **지문 래퍼 함수의 본문 «밖»**에 있다(그 함수는 S2 블록보다 **위**에서 끝난다). 그래서 좌석 증명 래퍼 지문 정본(`scripts/check/seat-proof-wrapper-canonical.json` · `64e900c5…`)은 **무변**이다 — 이 문서를 12-07 고정 사본에 적용한 `scripts/check/fixtures/control-room-dispatch-worker-2026-12-09-hyk402-s3-enforce-applied.ps1.txt` 에서 지문을 다시 계산하면 같은 값이다(기존 동기화 검사가 그 사본을 등록 복사본으로 잰다).

## 부품 계약 (이 라운드 실측)

- `scripts/relay/seat-role-bind-cli.mjs --record-only …` 의 stdout 한 줄 JSON `{"seat_bind":{…}}` 에 **차단 필드 `enforce_block`**(값 = 판정 사유 문자열)이 **조건부로 하나 더해진다**. 조건 = ⓐ 판정이 `MISMATCH` ⓑ `--registry-path` 와 **같은 폴더**의 `seat-role-bind-enforce.json` 이 «JSON 객체 ∧ `enabled` 가 정확히 불리언 `true`». **새 CLI 인자는 없다** — 그래서 S3 인자 계약(`seat-role-bind-cli` 등재)이 낡지 않는다.
- ⭐**종료 코드는 지금처럼 언제나 0** 이다. 라이브 S2 블록은 CLI 를 `Start-Job` 으로 불러 종료 코드를 버린다 — 그래서 신호는 **stdout JSON 필드 하나**이고, 이 문서의 블록이 S2 블록이 이미 파싱한 `$seatBindObj` 에서 그 필드를 읽는다(S2 블록 줄은 한 글자도 바뀌지 않는다).
- 켜짐은 **표지 값 하나뿐**이다: `{"enabled": true}`(불리언). 표지 없음 · 빈 파일 · 깨진 JSON · 배열 · 문자열 · `"true"` · 숫자 `1` · `false` · `{"enabled": false}` 는 전부 «꺼짐»이며 CLI 출력 **바이트가 S2 와 같다**(시험 값 표 · 40aa3d2 판 CLI 와 같은 합성 입력 대조).
- 표지는 `MISMATCH` 일 때만 읽는다(그 밖의 판정은 파일을 열지도 않는다).

## 이 패치가 «하는 것 · 하지 않는 것»

- 하는 것: 표지가 켜진 상태에서 `MISMATCH` 가 나온 배달을 **`[2/3]`(배정 기록 생성) 전에** `exit 13` 으로 거부한다 — 배정 기록 · 영수증 · 입력 전달이 **아직 하나도 만들어지기 전**이다.
- 하지 않는 것: **좌석 교체 0 · 기존 [1/3] 선별 무변 · 영수증 새 칸 0 · 새 인자 0 · 관제실 절대경로 박기 0.** `Write-Error` 를 `exit` 앞에 쓰지 않는다(`$ErrorActionPreference = "Stop"` 에서 `Write-Error` 가 `exit` 를 삼킨다 — HYK-400 문서 I5 와 같은 교훈이라 `Write-Host` 뒤 `exit`).

## 적용 순서 · 되돌림

1. 이 저장소 라운드 병합 → 본체 ff → (그 뒤 ORCH 가) 위 블록 1개를 관제실 `dispatch-worker.ps1` 에 적용. 적용 전 백업 필수. **표지는 이 단계에서 만들지 않는다.**
2. 적용 뒤 첫 실 배달 1회: 화면에 `SEAT_ROLE_BIND_REFUSED` 가 **뜨지 않는** 것(표지 없음 = 오늘과 같음)을 확인한다.
3. 막기를 켤 때는 **별도 판정 + 한용 사전 고지** 뒤 ORCH 가 표지 `{"enabled": true}` 를 `seat-launch-registry.jsonl` 과 같은 폴더(`$PSScriptRoot`)에 쓴다. 끄기 = 표지를 지우거나 `enabled` 를 `false` 로.
4. 되돌림: 삽입 블록을 지우면 원상이다(다른 줄을 건드리지 않는다).
5. **저장소 CLI 판본이 S3 이전**이면 차단 필드를 모르므로 블록이 아무것도 못 본다 — 막지 않는 방향(안전한 쪽)으로만 틀린다. 반대로 S3 CLI + 이 블록 미적용이면 필드만 출력에 있고 아무도 읽지 않는다.

## 정직 한계 (⛔줄이지 마라)

- ⓐ **이 문서는 적용되지 않았다.** 이 라운드 병합만으로는 어떤 배달도 바뀌지 않는다. 검증된 것은 «CLI 가 합성 입력에서 표지 값 표대로 필드를 더하고(또는 더하지 않고), 이 블록이 합성 ps1 조각에서 파서 오류 없이 필드 유무대로 `exit 13` / 계속으로 갈린다» 까지다. **관제실 실물에 적용해 본 적이 없고, Windows PowerShell 5.1 에서의 동작은 못 쟀다**(시험은 이 기계의 `pwsh` 로 돌렸다).
- ⓑ ⭐**`UNDECIDABLE` · `ERROR` 는 표지가 켜져도 막지 않는다**(기록만). 등록부 공백 · 등록이 배달보다 늦음 · 손으로 띄운 미등록 좌석 · CLI 부재 · 20초 시간 초과 · 출력 읽기 실패는 전부 **통과**한다. 판정 불가를 «일치»로 접지는 않지만 «거부»로도 접지 않는다 — 막기가 «양의 증거로 어긋난 것»에만 닿는다.
- ⓒ ⭐**correction 키 건너뛰기 규칙은 «집계 전용 그대로»**다(`classifyReceiptBinding` — 지난 영수증 집계만 탄다 · 배달 순간 판정은 타지 않는다). 차단 전환의 선행 조건 중 «그 규칙 닫기의 방식 판정»은 **이 라운드가 닫지 않았다**(S2 문서의 선행 조건 1번 그대로 열려 있다).
- ⓓ ⭐**표지는 ORCH 가 쓸 수 있다**(같은 계정이 쓰는 관제실 파일). 표지가 켜져도 **배달기 밖에서 `orca orchestration dispatch` 를 직접 치는 경로**는 이 결선을 우회한다(S2 문서와 같은 한계 · gap#96). `-Role` 자체를 틀리게 주면 그 값으로 판정한다(gap#81).
- ⓔ **TOCTOU**: 판정 입력 `terminal list` 는 `[1/3]` 의 스냅샷이다. 그 뒤에 생긴 좌석은 보지 못한다.
- ⓕ `exit 13` 은 «다음 빈 번호 후보»일 뿐 관제실 종료코드 번호 원장과 **대조하지 못했다** — 적용 때 확정한다.
- ⓖ **known-gaps 새 항목은 이 라운드가 쓰지 않았다**(`docs/enforcement-known-gaps.md` 는 PR #403 이 만지고 있어 겹침을 피했다). 403 병합 뒤 ORCH 가 위 ⓐ~ⓕ 를 gap 항목으로 옮긴다.
- ⓗ 이 차단은 **라이브 강제표면 신설**이다 — 켜기 전 한용 사전 고지가 필요하다(판정 1620 2-2). 켜기 전에 `seat-role-bind-cli.mjs --audit-receipts` 집계로 `MISMATCH` 가 0 인지 다시 본다.
