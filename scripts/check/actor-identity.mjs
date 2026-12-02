// HYK-268-actor-identity-1 · 신원 축 조각 A -- 공통 행위자 신원 판정기.
//
// 하는 일은 «계산» 하나다: 지금 이 프로세스가 «자기 환경에서 주장하는 pane ·
// 역할» 과, 좌석 등록부 · 배정 기록이 말하는 사실을 맞대어 두 가지 결과를 낸다.
//   relation        = 내 pane 과 배정 기록의 관계
//                     SELF_ASSIGNEE · OTHER_PANE · NO_PANE · NO_RECORD
//   env_vs_registry = env 역할과 등록부 역할의 관계
//                     MATCH · MISMATCH · ENV_UNSET · PANE_UNREGISTERED
// 역할은 env 가 아니라 «등록부» 에서 읽는다(env 는 주장일 뿐이다). 등록부는
// 덧붙이기 전용 줄 목록이라 paneKey 별로 «처음 줄» 만 믿는다 -- 나중에 덧붙인
// 같은 pane 의 줄(역할 위조)은 무시된다.
//
// 순수 함수다. 입력은 전부 호출자가 넘긴다: 파일 · 시계 · 환경 값 · 네트워크 ·
// 자식 프로세스에 닿지 않고, import 도 없다. 던지지 않고(어떤 입력에도 정해진 값
// 하나), 입력을 바꾸지 않으며(정렬 · 삭제 · 덧쓰기 0), 결과는 얼려서 돌려준다.
// 이 모듈은 조각 B 가 결선했다 -- relay-handshake.mjs 가 소비 «호출자 그림자 기록»을
// 만들 때 judgeActorIdentity 를 부른다(선택적 동적 import · 기록만). 차단(조각 E)은 아직
// 어디에도 결선되어 있지 않고 다른 라운드의 몫이다.
//
// 설계에 없던 경계(시험이 하나씩 고정한다):
//   - 문자열 아닌 값 · 빈 문자열 · 공백뿐인 값은 «없음» 으로 본다(형 변환 0).
//   - pane · 역할 비교는 앞뒤 공백을 걷고 대소문자를 무시한다(기존 G1 대조가
//     pane key 와 역할을 toLowerCase 로 비교하는 규칙과 같다).
//   - env pane 과 배정 기록이 둘 다 없으면 relation = NO_PANE (env 쪽이 먼저).
//   - env pane 이 없으면 env_vs_registry = ENV_UNSET (등록부를 찾지 않는다).
//   - pane 미등록과 env 역할 없음이 겹치면 PANE_UNREGISTERED 가 먼저다.
//   - 깨진 등록부 줄(객체 아님 · paneKey 없음 · role 없음)은 건너뛰고 개수만
//     registry_skipped_lines 로 알린다. 등록부가 배열이 아니면 빈 등록부로 보고
//     registry_usable = false.

export const RELATIONS = Object.freeze([
  "SELF_ASSIGNEE",
  "OTHER_PANE",
  "NO_PANE",
  "NO_RECORD",
]);

export const ENV_VS_REGISTRY = Object.freeze([
  "MATCH",
  "MISMATCH",
  "ENV_UNSET",
  "PANE_UNREGISTERED",
]);

function isObject(value) {
  return typeof value === "object" && value !== null;
}

// 문자열만 인정하고 앞뒤 공백을 걷는다. 그 밖의 값은 빈 문자열(= 없음).
function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

// pane key · 역할 비교용 정규형(공백을 걷고 소문자).
function norm(value) {
  return text(value).toLowerCase();
}

// 등록부를 한 번 훑어 pane 별 «처음 줄» 의 역할 원문을 모은다. 입력 배열은
// 읽기만 한다(복사 · 정렬 없이 순서대로 순회).
function scanRegistry(records) {
  const firstRoleByPane = new Map();
  if (!Array.isArray(records)) {
    return { usable: false, skipped: 0, firstRoleByPane };
  }
  let skipped = 0;
  for (const line of records) {
    const pane = isObject(line) ? norm(line.paneKey) : "";
    const role = isObject(line) ? text(line.role) : "";
    if (!pane || !role) {
      skipped += 1;
      continue;
    }
    if (!firstRoleByPane.has(pane)) firstRoleByPane.set(pane, line.role);
  }
  return { usable: true, skipped, firstRoleByPane };
}

function relationOf(envPane, dispatchRecord) {
  if (!envPane) return "NO_PANE";
  const assigned = isObject(dispatchRecord)
    ? norm(dispatchRecord.assignee_pane_key)
    : "";
  if (!assigned) return "NO_RECORD";
  return assigned === envPane ? "SELF_ASSIGNEE" : "OTHER_PANE";
}

// env 쪽 주장(pane · 역할)과 등록부의 처음 줄을 맞댄다.
// 반환: { status, registryRole }
function compareWithRegistry(envPane, envRole, firstRoleByPane) {
  if (!envPane) return { status: "ENV_UNSET", registryRole: null };
  if (!firstRoleByPane.has(envPane)) {
    return { status: "PANE_UNREGISTERED", registryRole: null };
  }
  const registryRole = firstRoleByPane.get(envPane);
  if (!envRole) return { status: "ENV_UNSET", registryRole };
  const same = envRole.toLowerCase() === norm(registryRole);
  return { status: same ? "MATCH" : "MISMATCH", registryRole };
}

function judge(input) {
  const envPane = norm(input.envPaneKey);
  const envRole = text(input.envRole);
  const registry = scanRegistry(input.registryRecords);
  const { status, registryRole } = compareWithRegistry(
    envPane,
    envRole,
    registry.firstRoleByPane,
  );
  return Object.freeze({
    relation: relationOf(envPane, input.dispatchRecord),
    env_vs_registry: status,
    registry_role: registryRole,
    env_role: envRole || null,
    registry_skipped_lines: registry.skipped,
    registry_usable: registry.usable,
    degraded: false,
  });
}

// 입력을 읽다가 던진 경우(throwing getter · Proxy 등)의 정해진 값. 판정 불능 =
// 양의 증거 없음(NO_PANE · ENV_UNSET)이며 degraded = true 로 알린다.
const DEGRADED = Object.freeze({
  relation: "NO_PANE",
  env_vs_registry: "ENV_UNSET",
  registry_role: null,
  env_role: null,
  registry_skipped_lines: 0,
  registry_usable: false,
  degraded: true,
});

// 입력 = { envPaneKey, envRole, registryRecords, dispatchRecord }
//   envPaneKey      이 프로세스의 pane key(env 에서 읽은 값을 호출자가 넘긴다)
//   envRole         이 프로세스의 역할 환경 값(호출자가 넘긴다)
//   registryRecords 좌석 등록부 줄 객체 배열(덧붙이기 순서 그대로)
//   dispatchRecord  배정 기록 한 건({ assignee_pane_key, ... })
export function judgeActorIdentity(input) {
  try {
    return judge(isObject(input) ? input : {});
  } catch {
    return DEGRADED;
  }
}
