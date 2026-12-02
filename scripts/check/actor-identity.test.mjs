// HYK-268-actor-identity-1 · 신원 축 조각 A -- 공통 행위자 신원 판정기 시험.
//
// 이 시험은 전부 합성 입력이다. 실제 `.harness` · 관제실 · 좌석 등록부 · 배달
// 원장 · Orca 는 읽지 않는다. 기대값은 시험 안에서 손으로 적은 값이며, 같은
// 함수(또는 그 흉내)로 만들지 않는다. 진입점은 새 모듈의 export 그 자체다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

import {
  judgeActorIdentity,
  RELATIONS,
  ENV_VS_REGISTRY,
} from "./actor-identity.mjs";

// 합성 pane key (실제 값 아님).
const PANE_A =
  "aaaaaaaa-0000-4000-8000-00000000000a:11111111-0000-4000-8000-000000000001";
const PANE_B =
  "bbbbbbbb-0000-4000-8000-00000000000b:22222222-0000-4000-8000-000000000002";
const PANE_C =
  "cccccccc-0000-4000-8000-00000000000c:33333333-0000-4000-8000-000000000003";

function reg(paneKey, role, extra = {}) {
  return {
    paneKey,
    role,
    engine: "claude",
    launchedAt: "2026-12-01T00:00:00.000Z",
    ...extra,
  };
}

function dispatch(assignee, extra = {}) {
  return {
    runtime_task_id: "task_synthetic0001",
    assignee_pane_key: assignee,
    status: "dispatched",
    ...extra,
  };
}

// 입력 한 벌을 만들고, 호출마다 필요한 칸만 덮어쓴다.
function input(over = {}) {
  return {
    envPaneKey: PANE_A,
    envRole: "CODER",
    registryRecords: [reg(PANE_A, "CODER")],
    dispatchRecord: dispatch(PANE_A),
    ...over,
  };
}

// 출력 전체를 손으로 적은 값과 비교한다 (칸 하나라도 어긋나면 빨강).
function expectOut(actual, want) {
  assert.deepEqual(actual, {
    relation: want.relation,
    env_vs_registry: want.env_vs_registry,
    registry_role: want.registry_role ?? null,
    env_role: want.env_role ?? null,
    registry_skipped_lines: want.registry_skipped_lines ?? 0,
    registry_usable: want.registry_usable ?? true,
    degraded: want.degraded ?? false,
  });
}

// ─── 1. 공개 상수 ───────────────────────────────────────────────────────

test("상수: RELATIONS 4종 · ENV_VS_REGISTRY 4종 · 얼린 배열 · 순서 고정", () => {
  assert.deepEqual(
    [...RELATIONS],
    ["SELF_ASSIGNEE", "OTHER_PANE", "NO_PANE", "NO_RECORD"],
  );
  assert.deepEqual(
    [...ENV_VS_REGISTRY],
    ["MATCH", "MISMATCH", "ENV_UNSET", "PANE_UNREGISTERED"],
  );
  assert.equal(Object.isFrozen(RELATIONS), true);
  assert.equal(Object.isFrozen(ENV_VS_REGISTRY), true);
  assert.equal(typeof judgeActorIdentity, "function");
});

// ─── 2. relation 4값 ────────────────────────────────────────────────────

test("relation SELF_ASSIGNEE: 내 pane = 배정 pane", () => {
  expectOut(judgeActorIdentity(input()), {
    relation: "SELF_ASSIGNEE",
    env_vs_registry: "MATCH",
    registry_role: "CODER",
    env_role: "CODER",
  });
});

test("relation OTHER_PANE: 내 pane 이 배정 pane 과 다르다", () => {
  expectOut(judgeActorIdentity(input({ dispatchRecord: dispatch(PANE_B) })), {
    relation: "OTHER_PANE",
    env_vs_registry: "MATCH",
    registry_role: "CODER",
    env_role: "CODER",
  });
});

test("relation NO_PANE: env pane 이 없다 (없음 · null · 빈 문자열)", () => {
  for (const missing of [undefined, null, ""]) {
    expectOut(judgeActorIdentity(input({ envPaneKey: missing })), {
      relation: "NO_PANE",
      env_vs_registry: "ENV_UNSET",
      registry_role: null,
      env_role: "CODER",
    });
  }
});

test("relation NO_RECORD: env pane 은 있으나 배정 기록이 없다 (없음 · null · 빈 객체)", () => {
  for (const missing of [undefined, null, {}]) {
    expectOut(judgeActorIdentity(input({ dispatchRecord: missing })), {
      relation: "NO_RECORD",
      env_vs_registry: "MATCH",
      registry_role: "CODER",
      env_role: "CODER",
    });
  }
});

// ─── 3. env_vs_registry 4값 (이름 붙은 칸 포함) ─────────────────────────

test("env_vs_registry MATCH: env 역할 = 등록부 역할", () => {
  expectOut(
    judgeActorIdentity(
      input({ envRole: "REVIEW", registryRecords: [reg(PANE_A, "REVIEW")] }),
    ),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "MATCH",
      registry_role: "REVIEW",
      env_role: "REVIEW",
    },
  );
});

test("MISMATCH: env 역할 값이 등록부 역할과 다르면(환경 값만 바꾼 위장) 등록부 대조에서 MISMATCH 로 드러난다", () => {
  const out = judgeActorIdentity(
    input({ envRole: "ORCH", registryRecords: [reg(PANE_A, "CODER")] }),
  );
  expectOut(out, {
    relation: "SELF_ASSIGNEE",
    env_vs_registry: "MISMATCH",
    registry_role: "CODER",
    env_role: "ORCH",
  });
  // 역할은 env 가 아니라 등록부에서 읽는다.
  assert.equal(out.registry_role, "CODER");
});

test("ENV_UNSET: env 역할 값이 비면(없음 · null · 빈 문자열 · 공백뿐) ENV_UNSET", () => {
  for (const empty of [undefined, null, "", "   ", "\t\n"]) {
    expectOut(judgeActorIdentity(input({ envRole: empty })), {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "ENV_UNSET",
      registry_role: "CODER",
      env_role: null,
    });
  }
});

test("env_vs_registry PANE_UNREGISTERED: 등록부에 내 pane 이 없다", () => {
  expectOut(
    judgeActorIdentity(
      input({ registryRecords: [reg(PANE_B, "PM"), reg(PANE_C, "REVIEW")] }),
    ),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "PANE_UNREGISTERED",
      registry_role: null,
      env_role: "CODER",
    },
  );
});

// ─── 4. 처음 줄 우선 (덧붙이기 위조 무력) ───────────────────────────────

test("처음 줄 우선 1: 처음 PM · 나중 ORCH(덧붙이기 위조) -> 등록부 역할 PM · env ORCH 면 MISMATCH", () => {
  const out = judgeActorIdentity(
    input({
      envRole: "ORCH",
      registryRecords: [reg(PANE_A, "PM"), reg(PANE_A, "ORCH")],
    }),
  );
  expectOut(out, {
    relation: "SELF_ASSIGNEE",
    env_vs_registry: "MISMATCH",
    registry_role: "PM",
    env_role: "ORCH",
  });
});

test("처음 줄 우선 2: 순서를 뒤집으면(처음 ORCH · 나중 PM) 등록부 역할 ORCH · env ORCH 면 MATCH · env PM 이면 MISMATCH", () => {
  const records = [reg(PANE_A, "ORCH"), reg(PANE_A, "PM")];
  expectOut(
    judgeActorIdentity(input({ envRole: "ORCH", registryRecords: records })),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "MATCH",
      registry_role: "ORCH",
      env_role: "ORCH",
    },
  );
  expectOut(
    judgeActorIdentity(input({ envRole: "PM", registryRecords: records })),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "MISMATCH",
      registry_role: "ORCH",
      env_role: "PM",
    },
  );
});

test("처음 줄 우선 3: 다른 pane 줄이 사이에 끼어도 pane 별로 처음 줄만 본다", () => {
  const records = [
    reg(PANE_B, "REVIEW"),
    reg(PANE_A, "CODER"),
    reg(PANE_B, "ORCH"),
    reg(PANE_A, "ORCH"),
  ];
  expectOut(
    judgeActorIdentity(input({ envRole: "CODER", registryRecords: records })),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "MATCH",
      registry_role: "CODER",
      env_role: "CODER",
    },
  );
  expectOut(
    judgeActorIdentity(
      input({
        envPaneKey: PANE_B,
        envRole: "REVIEW",
        registryRecords: records,
      }),
    ),
    {
      relation: "OTHER_PANE",
      env_vs_registry: "MATCH",
      registry_role: "REVIEW",
      env_role: "REVIEW",
    },
  );
});

// ─── 5. 설계에 없던 경계 (하나로 정하고 고정) ───────────────────────────

test("경계 1: env pane 도 배정 기록도 없으면 NO_PANE (env 쪽 부재가 먼저)", () => {
  expectOut(
    judgeActorIdentity(
      input({ envPaneKey: undefined, dispatchRecord: undefined }),
    ),
    {
      relation: "NO_PANE",
      env_vs_registry: "ENV_UNSET",
      registry_role: null,
      env_role: "CODER",
    },
  );
});

test("경계 2: 공백뿐인 env pane 은 없음으로 본다 -> NO_PANE · ENV_UNSET", () => {
  expectOut(judgeActorIdentity(input({ envPaneKey: "  \t " })), {
    relation: "NO_PANE",
    env_vs_registry: "ENV_UNSET",
    registry_role: null,
    env_role: "CODER",
  });
});

test("경계 3: 문자열 아닌 env pane · env 역할은 없음으로 본다 (형 변환 0)", () => {
  for (const bad of [42, true, {}, [], ["x"]]) {
    expectOut(judgeActorIdentity(input({ envPaneKey: bad })), {
      relation: "NO_PANE",
      env_vs_registry: "ENV_UNSET",
      registry_role: null,
      env_role: "CODER",
    });
    expectOut(judgeActorIdentity(input({ envRole: bad })), {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "ENV_UNSET",
      registry_role: "CODER",
      env_role: null,
    });
  }
});

test("경계 4: 배정 기록의 assignee_pane_key 가 없음 · 빈 문자열 · 공백뿐 · 문자열 아님이면 NO_RECORD", () => {
  for (const bad of [undefined, null, "", "  ", 7, {}, []]) {
    expectOut(judgeActorIdentity(input({ dispatchRecord: dispatch(bad) })), {
      relation: "NO_RECORD",
      env_vs_registry: "MATCH",
      registry_role: "CODER",
      env_role: "CODER",
    });
  }
  // 배정 기록이 객체가 아니어도 같다.
  for (const bad of ["x", 7, true, [dispatch(PANE_A)]]) {
    assert.equal(
      judgeActorIdentity(input({ dispatchRecord: bad })).relation,
      "NO_RECORD",
    );
  }
});

test("경계 5: pane 비교는 앞뒤 공백을 걷고 대소문자를 무시한다 (기존 G1 의 toLowerCase 규칙과 같다)", () => {
  const upper = PANE_A.toUpperCase();
  expectOut(
    judgeActorIdentity(
      input({ envPaneKey: `  ${PANE_A} `, dispatchRecord: dispatch(upper) }),
    ),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "MATCH",
      registry_role: "CODER",
      env_role: "CODER",
    },
  );
  // 등록부 쪽 pane 도 같은 규칙으로 찾는다.
  expectOut(
    judgeActorIdentity(input({ registryRecords: [reg(` ${upper}`, "CODER")] })),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "MATCH",
      registry_role: "CODER",
      env_role: "CODER",
    },
  );
  // 정말 다른 pane 은 여전히 OTHER_PANE.
  assert.equal(
    judgeActorIdentity(
      input({ envPaneKey: PANE_B, dispatchRecord: dispatch(PANE_A) }),
    ).relation,
    "OTHER_PANE",
  );
});

test("경계 6: 역할 비교는 앞뒤 공백을 걷고 대소문자를 무시한다 · 출력 env_role 은 걷은 값 · registry_role 은 등록부 원문", () => {
  expectOut(
    judgeActorIdentity(
      input({ envRole: "  coder\t", registryRecords: [reg(PANE_A, "CODER")] }),
    ),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "MATCH",
      registry_role: "CODER",
      env_role: "coder",
    },
  );
  // 철자가 다르면(공백 · 대소문자만이 아니라) MISMATCH.
  assert.equal(
    judgeActorIdentity(input({ envRole: "CODERS" })).env_vs_registry,
    "MISMATCH",
  );
});

test("경계 7: 깨진 등록부 줄(객체 아님 · paneKey 없음 · role 없음)은 건너뛰고 개수만 센다", () => {
  const broken = [
    null,
    undefined,
    42,
    "line",
    ["array"],
    {},
    { role: "ORCH" }, // paneKey 없음
    { paneKey: PANE_A }, // role 없음
    { paneKey: PANE_A, role: "" }, // role 빈 문자열
    { paneKey: PANE_A, role: "  " }, // role 공백뿐
    { paneKey: PANE_A, role: 7 }, // role 문자열 아님
    { paneKey: 7, role: "ORCH" }, // paneKey 문자열 아님
    { paneKey: "  ", role: "ORCH" }, // paneKey 공백뿐
  ];
  const records = [...broken, reg(PANE_A, "CODER")];
  expectOut(judgeActorIdentity(input({ registryRecords: records })), {
    relation: "SELF_ASSIGNEE",
    env_vs_registry: "MATCH",
    registry_role: "CODER",
    env_role: "CODER",
    registry_skipped_lines: 13,
  });
  // 깨진 줄만 있으면 pane 이 등록되지 않은 것과 같다.
  expectOut(judgeActorIdentity(input({ registryRecords: broken })), {
    relation: "SELF_ASSIGNEE",
    env_vs_registry: "PANE_UNREGISTERED",
    registry_role: null,
    env_role: "CODER",
    registry_skipped_lines: 13,
  });
});

test("경계 8: 등록부가 배열이 아니면(없음 · null · 객체 · 문자열) 빈 등록부로 보고 registry_usable=false", () => {
  for (const bad of [
    undefined,
    null,
    {},
    "x",
    5,
    { length: 1, 0: reg(PANE_A, "CODER") },
  ]) {
    expectOut(judgeActorIdentity(input({ registryRecords: bad })), {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "PANE_UNREGISTERED",
      registry_role: null,
      env_role: "CODER",
      registry_usable: false,
    });
  }
});

test("경계 9: env pane 이 없으면 env 역할이 있어도 등록부를 찾지 않고 ENV_UNSET", () => {
  expectOut(
    judgeActorIdentity(input({ envPaneKey: undefined, envRole: "ORCH" })),
    {
      relation: "NO_PANE",
      env_vs_registry: "ENV_UNSET",
      registry_role: null,
      env_role: "ORCH",
    },
  );
});

test("경계 10: pane 미등록 + env 역할 없음이면 PANE_UNREGISTERED 가 먼저 (등록부 사실이 env 부재보다 앞)", () => {
  expectOut(
    judgeActorIdentity(
      input({ envRole: "", registryRecords: [reg(PANE_B, "PM")] }),
    ),
    {
      relation: "SELF_ASSIGNEE",
      env_vs_registry: "PANE_UNREGISTERED",
      registry_role: null,
      env_role: null,
    },
  );
});

// ─── 6. 던지지 않음 · 입력 동결 · 출력 얼림 ─────────────────────────────

test("던지지 않음: 입력 전체가 이상해도 정해진 값 하나(NO_PANE · ENV_UNSET)를 낸다", () => {
  const fallbackOut = {
    relation: "NO_PANE",
    env_vs_registry: "ENV_UNSET",
    registry_role: null,
    env_role: null,
    registry_skipped_lines: 0,
    registry_usable: false,
    degraded: false,
  };
  for (const bad of [
    undefined,
    null,
    0,
    42,
    "x",
    true,
    [],
    [1, 2],
    () => 1,
    Symbol("s"),
  ]) {
    let out;
    assert.doesNotThrow(() => {
      out = judgeActorIdentity(bad);
    });
    assert.deepEqual(out, fallbackOut);
  }
  assert.doesNotThrow(() => judgeActorIdentity());
});

test("던지지 않음: 읽다가 던지는 입력(throwing getter · Proxy)에서도 던지지 않고 degraded=true 한 값", () => {
  const trap = new Proxy(
    {},
    {
      get() {
        throw new Error("boom");
      },
    },
  );
  const wanted = {
    relation: "NO_PANE",
    env_vs_registry: "ENV_UNSET",
    registry_role: null,
    env_role: null,
    registry_skipped_lines: 0,
    registry_usable: false,
    degraded: true,
  };
  assert.deepEqual(judgeActorIdentity(trap), wanted);
  const bad = input();
  Object.defineProperty(bad, "envRole", {
    get() {
      throw new Error("boom");
    },
  });
  assert.deepEqual(judgeActorIdentity(bad), wanted);
  // 등록부 안 줄 하나가 던지는 Proxy 여도 던지지 않는다.
  assert.doesNotThrow(() =>
    judgeActorIdentity(
      input({ registryRecords: [trap, reg(PANE_A, "CODER")] }),
    ),
  );
});

test("입력 동결: Object.freeze 한 입력(깊이까지)으로 호출해도 정상이고 호출 전후 깊은 비교가 같다", () => {
  const unsorted = [
    reg(PANE_C, "REVIEW"),
    reg(PANE_A, "PM"),
    reg(PANE_B, "ORCH"),
    reg(PANE_A, "ORCH"),
    { broken: true },
  ];
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const before = clone(unsorted);
  const dispatchBefore = clone(dispatch(PANE_A));
  // (1) 깊이 얼린 입력
  const deepFreeze = (o) => {
    if (o && typeof o === "object") {
      Object.values(o).forEach(deepFreeze);
      Object.freeze(o);
    }
    return o;
  };
  const frozenIn = deepFreeze({
    envPaneKey: PANE_A,
    envRole: "ORCH",
    registryRecords: clone(unsorted),
    dispatchRecord: dispatch(PANE_A),
  });
  expectOut(judgeActorIdentity(frozenIn), {
    relation: "SELF_ASSIGNEE",
    env_vs_registry: "MISMATCH",
    registry_role: "PM",
    env_role: "ORCH",
    registry_skipped_lines: 1,
  });
  // (2) 안 얼린 입력 -- 제자리 정렬 · 삭제 · 덧쓰기가 있으면 깊은 비교가 어긋난다.
  const live = {
    envPaneKey: PANE_A,
    envRole: "ORCH",
    registryRecords: unsorted,
    dispatchRecord: dispatch(PANE_A),
  };
  judgeActorIdentity(live);
  assert.deepEqual(unsorted, before);
  assert.deepEqual(live.dispatchRecord, dispatchBefore);
  assert.equal(live.envPaneKey, PANE_A);
  assert.equal(live.envRole, "ORCH");
  assert.equal(live.registryRecords, unsorted);
});

test("출력 얼림: 반환 객체는 Object.freeze 되어 있고 칸 7개 뿐이다", () => {
  const out = judgeActorIdentity(input());
  assert.equal(Object.isFrozen(out), true);
  assert.deepEqual(Object.keys(out).sort(), [
    "degraded",
    "env_role",
    "env_vs_registry",
    "registry_role",
    "registry_skipped_lines",
    "registry_usable",
    "relation",
  ]);
  assert.equal(RELATIONS.includes(out.relation), true);
  assert.equal(ENV_VS_REGISTRY.includes(out.env_vs_registry), true);
  // 폴백 값도 얼려 있다.
  assert.equal(Object.isFrozen(judgeActorIdentity(null)), true);
});

// ─── 7. 정적 가드 · TZ=UTC ──────────────────────────────────────────────

test("정적 가드: 모듈 소스에 파일 · 시계 · 환경 값 · 네트워크 · 자식 프로세스 접근과 import 가 없다", () => {
  const src = readFileSync(
    new URL("./actor-identity.mjs", import.meta.url),
    "utf8",
  );
  // 주석을 걷어낸 코드 본문만 본다.
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const banned = [
    /\bfs\b/,
    /node:/,
    /\bchild_process\b/,
    /\bprocess\b/,
    /\bDate\b/,
    /\bperformance\b/,
    /\bfetch\b/,
    /\bXMLHttpRequest\b/,
    /\brequire\s*\(/,
    /\bimport\s*\(/,
    /\bsetTimeout\b/,
    /\bMath\.random\b/,
    /\bhttps?:\/\//,
  ];
  for (const re of banned) {
    assert.equal(re.test(code), false, `금지 패턴: ${re}`);
  }
  const imports = [
    ...code.matchAll(/^\s*import\s[^;]*?from\s+["']([^"']+)["']/gm),
  ].map((m) => m[1]);
  assert.deepEqual(imports, []);
});

test("TZ=UTC 자식 프로세스 1회: 같은 합성 입력 · 이 모듈은 시계를 읽지 않으므로 자식 시계와 무관하게 같은 판정", () => {
  const sample = input({
    envRole: "ORCH",
    registryRecords: [reg(PANE_A, "PM"), reg(PANE_A, "ORCH")],
  });
  const moduleUrl = new URL("./actor-identity.mjs", import.meta.url).href;
  const child = [
    `import(${JSON.stringify(moduleUrl)}).then((m) => {`,
    "  const chunks = [];",
    '  process.stdin.on("data", (c) => chunks.push(c));',
    '  process.stdin.on("end", () => {',
    '    const a = JSON.parse(Buffer.concat(chunks).toString("utf8"));',
    "    process.stdout.write(JSON.stringify(m.judgeActorIdentity(a)));",
    "  });",
    "});",
  ].join("\n");
  const env = { TZ: "UTC" };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const out = spawnSync(process.execPath, ["-e", child], {
    input: JSON.stringify(sample),
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), {
    relation: "SELF_ASSIGNEE",
    env_vs_registry: "MISMATCH",
    registry_role: "PM",
    env_role: "ORCH",
    registry_skipped_lines: 0,
    registry_usable: true,
    degraded: false,
  });
});
