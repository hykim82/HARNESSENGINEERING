// HYK-327-wire-1 (coder-task.md §2-6) -- "적용 후" 합성 표적 계약 시험,
// seat-proof-wrapper-shape 쪽. dispatch-arg-contract-hyk327-applied-
// snapshot.test.mjs의 자매 시험이다(같은 원본 계열 픽스처, 다른 검사기).
//
// 이 시험이 확인하는 것: coder-task.md §2가 제안한 세 조각(HYK-315·
// HYK-323·HYK-319)을 적용해도 Invoke-SeatProofGate 함수 «본문 자체»는
// 건드리지 않으므로(세 조각 모두 그 함수 호출부보다 앞쪽에서만
// 삽입/이동한다), 함수 본문 지문은 그대로 유지되고
// WRAPPER_CHANGED: NO가 유지된다는 것을 미리 고정해 둔다(coder-task.md
// §0 비타협8 "열리지 않는 문을 만들지 마라").
//
// HYK-415-canonical-sync-2 (2026-09-01): 이 시험은 원래 공유 픽스처
// `dispatch-worker-snapshot-2026-08-20-hyk327-applied.ps1.txt`를 읽었으나,
// canonical.json이 post-HYK-271 지문으로 갱신되면서 그 공유 픽스처(여전히
// pre-HYK-271 본문)와 정본이 어긋나게 됐다. 그 공유 픽스처는
// control-room-patch-apply-hyk286-collect.test.mjs·
// control-room-patch-apply-hyk327-wire.test.mjs·
// dispatch-arg-contract-hyk327-applied-snapshot.test.mjs·
// dispatch-arg-contract-snapshot.test.mjs·codex-snapshot-behavior.test.mjs
// 5개 시험이 **정확한 SHA-256 자기대조**로 고정해 두고 있어(각 파일의
// SOURCE_SHA256/EXPECTED_SHA256 상수), 그 파일 자체를 고치면 이 5개가
// 전부 깨진다 -- 이 시험이 필요로 하는 것(Invoke-SeatProofGate 본문이
// 정본과 일치)과 무관한 회귀다. 그래서 공유 픽스처는 그대로 두고, 그
// 파일에서 Invoke-SeatProofGate 함수 본문만 post-HYK-271로 치환한 전용
// 사본(`...-hyk271-synced.ps1.txt`, control-room-patch-canonical-sync.mjs
// 의 PINNED_FUNCTION_REGISTRY에도 등록됨)을 새로 만들어 이 시험만 그
// 사본을 읽도록 바꿨다 -- 이 파일 밖 5개 시험은 원본 공유 픽스처를 계속
// 그대로 쓰므로 무영향이다.
//
// HYK-507-canonical-fp-2 (판정 1258 3-2 · 정본 승계): 저장소 정본이 HOLD 두
// 단위(:604 · :640) 적용본 64e900c5 로 바뀌었다. 이 사본은 HYK-271 결선까지만
// 적용된 910dfbcd 시절 본문이라(이력 · MENTION_BASELINE 에서 reference) 이
// 시험의 뜻 -- «세 조각을 적용해도 함수 본문 지문은 그대로» -- 은 옛 정본을
// 임시 json 으로 따로 못 박아 그 정본에 대해 확인한다(손으로 적은 910dfbcd).
// 실제 정본(64e900c5)과는 일치하지 않음을 둘째 칸이 따로 못 박는다.
//
// ⛔관제실 실물 파일 무변경, 이 저장소 픽스처만 대상(§0 비타협2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { judgeSeatProofWrapper } from "./seat-proof-wrapper-shape.mjs";

const FIXTURE_PATH = fileURLToPath(
  new URL(
    "./fixtures/dispatch-worker-snapshot-2026-08-20-hyk327-applied-hyk271-synced.ps1.txt",
    import.meta.url,
  ),
);
const CANONICAL_PATH = fileURLToPath(
  new URL("./seat-proof-wrapper-canonical.json", import.meta.url),
);
// 손으로 적은 값(프로덕션 함수로 만들지 않는다).
const OLD_CANONICAL_SHA256 =
  "910dfbcd0527f74b29b508981bfcd982afbc67153da86abb02043b036f007156";
const NEW_CANONICAL_SHA256 =
  "64e900c56547bc5540177e030edc20b689d25583913e1e678687507b7c46f76e";

// 옛 정본을 임시 json 으로 따로 못 박는다(읽어 되돌려 쓴다 -- 실제 JSON 경로를 탄다).
function readOldCanonicalFromTempJson() {
  const dir = mkdtempSync(join(tmpdir(), "hyk327-old-canonical-"));
  try {
    const p = join(dir, "old-canonical-910dfbcd.json");
    writeFileSync(
      p,
      JSON.stringify({
        functionName: "Invoke-SeatProofGate",
        sha256: OLD_CANONICAL_SHA256,
      }),
      "utf8",
    );
    return JSON.parse(readFileSync(p, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("적용 후 합성 픽스처는 seat-proof-wrapper-shape 검사기에서 WRAPPER_CHANGED: NO다(함수 본문 무변경 확인)", async () => {
  const scriptText = readFileSync(FIXTURE_PATH, "utf8");
  const canonical = readOldCanonicalFromTempJson();
  const result = await judgeSeatProofWrapper(scriptText, canonical);
  assert.equal(
    result.verdict,
    "OK",
    `적용 후 합성본에서 래퍼 함수 지문이 달라졌다(WRAPPER_CHANGED: YES, reasonCode=${result.reasonCode}) -- coder-task.md §2 제안 문면이 Invoke-SeatProofGate 함수 본문을 건드리지 않는다는 전제가 깨졌을 수 있다: ${JSON.stringify(result)}`,
  );
});

test("정본 승계(HYK-507-canonical-fp-2): 같은 사본은 실제 정본(손으로 적은 64e900c5)과는 CANONICAL_MISMATCH -- 910dfbcd 시절 이력 사본이라는 뜻", async () => {
  const scriptText = readFileSync(FIXTURE_PATH, "utf8");
  const real = JSON.parse(readFileSync(CANONICAL_PATH, "utf8"));
  assert.equal(real.sha256, NEW_CANONICAL_SHA256);
  const result = await judgeSeatProofWrapper(scriptText, real);
  assert.equal(result.verdict, "BROKEN");
  assert.equal(result.reasonCode, "CANONICAL_MISMATCH");
});
