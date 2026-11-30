import test from "node:test";
import assert from "node:assert/strict";
import { worksheet } from "../src/engine.ts";
import {
  entry,
  validSession,
  defaults,
  generate,
  start,
  load,
  storageKey,
} from "../src/session.ts";
const cases = [
  [0, ["46", "38"], "84"],
  [0, ["99", "1"], "100"],
  [0, ["99", "99", "99"], "297"],
  [1, ["100", "1"], "99"],
  [1, ["302", "178"], "124"],
  [1, ["100", "100"], "0"],
  [2, ["27", "13"], "351"],
  [2, ["105", "20"], "2100"],
  [2, ["99", "99"], "9801"],
  [2, ["0", "7"], "0"],
  [3, ["1005", "5"], "201"],
  [3, ["123", "12"], "10", 3],
  [3, ["3", "5"], "0", 3],
  [3, ["0", "7"], "0"],
  [2, ["12.3", "0.4"], "4.92"],
  [3, ["1.2", "0.3"], "4"],
  [3, ["1", "8"], "0.125", 0, true],
  [3, ["12.50", "0.5"], "25.0"],
  [2, ["0.1", "0.1"], "0.01"],
];
for (const [op, nums, out, rem = 0, fractional = false] of cases)
  test(nums.join(" / "), () => {
    const w = worksheet({ op, nums, fractional });
    assert.equal(w.result, out);
    assert.equal(w.remainder, rem);
    assert.ok(w.steps.length);
    assert.ok(w.steps.every((x) => /^[0-9.]$/.test(x.value)));
    const coords = new Set();
    for (const c of w.cells) {
      const k = [c.row, c.col, !!c.point].join(":");
      assert.ok(!coords.has(k), "overlapping cell " + k);
      coords.add(k);
    }
  });
test("carry and cascading borrow order", () => {
  assert.deepEqual(
    worksheet({ op: 0, nums: ["46", "38"] }).steps.map((s) => s.value),
    ["1", "4", "8"],
  );
  assert.deepEqual(
    worksheet({ op: 1, nums: ["100", "1"] }).steps.map((s) => s.value),
    ["1", "0", "1", "9", "9", "9"],
  );
});
test("seeded generation, exact integer and fractional identities", () => {
  for (let seed = 0; seed < 120; seed++)
    for (const op of [0, 1, 2, 3]) {
      const cfg = {
        ...defaults,
        op,
        da: op >= 2 ? seed % 2 : 0,
        db: op >= 2 ? Math.floor(seed / 2) % 2 : 0,
        terms: (seed % 2) + 2,
      };
      const p = generate(cfg, seed),
        w = worksheet(p),
        ns = p.nums.map(Number);
      assert.deepEqual(p, generate(cfg, seed));
      const n = Number(w.result);
      if (op === 3) assert.ok(Math.abs(ns[0] - ns[1] * n - w.remainder) < 1e-8);
      else
        assert.ok(
          Math.abs(
            n -
              (op === 2
                ? ns[0] * ns[1]
                : op === 1
                  ? ns[0] - ns[1]
                  : ns.reduce((a, b) => a + b)),
          ) < 1e-8,
        );
    }
});
test("invalid and incompatible settings", () => {
  assert.throws(() => worksheet({ op: 3, nums: ["0", "0"] }));
  assert.throws(() => generate({ ...defaults, op: 1, a: 1, b: 3 }, 15));
  assert.throws(() => generate({ ...defaults, op: 3, a: 0, da: 0 }, 1));
});
test("storage validation and recovery", () => {
  const s = start([{ op: 2, nums: ["3", "6"] }]);
  assert.ok(validSession(s));
  s.items[0].values[0] = "<";
  assert.equal(validSession(s), false);
  globalThis.localStorage = {
    getItem: (key) => {
      assert.equal(key, storageKey);
      return "{";
    },
  };
  assert.ok(load().warning);
  assert.deepEqual(entry({ op: 0, nums: ["1", "2"] }).values, [""]);
});
test("4000 generated layouts keep distinct cells", () => {
  for (let seed = 0; seed < 1000; seed++)
    for (const op of [0, 1, 2, 3]) {
      const p = generate({ ...defaults, op, a: 3, b: op === 1 ? 3 : 2 }, seed),
        w = worksheet(p),
        seen = new Set();
      for (const c of w.cells) {
        const key = [c.row, c.col, !!c.point].join(":");
        assert.ok(!seen.has(key), JSON.stringify(p));
        seen.add(key);
      }
    }
});
test("history is limited to 100 review questions", async () => {
  const { limitHistory } = await import("../src/session.ts");
  const session = start(
    Array.from({ length: 20 }, () => ({ op: 0, nums: ["1", "2"] })),
  );
  assert.equal(
    limitHistory(Array.from({ length: 30 }, () => session)).length,
    5,
  );
});
test("multiplication finishes all partial products before summing each place", () => {
  for (const nums of [
    ["27", "13"],
    ["99", "99"],
    ["105", "20"],
  ]) {
    const w = worksheet({ op: 2, nums });
    const first = w.steps.findIndex((s) => s.phase === "sum");
    assert.ok(first > 0);
    const lastPartial = w.steps.filter(
      (s) =>
        s.cell.row < w.steps[first].cell.row &&
        s.phase !== "sum" &&
        !s.cell.point,
    );
    assert.ok(lastPartial.every((s) => w.steps.indexOf(s) < first));
    const finalDigits = w.steps.filter(
      (s) => s.phase === "sum" && !s.guide.includes("繰り上がり"),
    );
    assert.equal(
      finalDigits
        .map((s) => s.value)
        .reverse()
        .join(""),
      String(
        Number(nums[0].replace(".", "")) * Number(nums[1].replace(".", "")),
      ),
    );
    assert.ok(w.cells.some((c) => c.text === "＋"));
  }
});
test("division omits borrow notes and bring-down shares the remainder row", () => {
  const w = worksheet({ op: 3, nums: ["201", "13"] });
  assert.ok(
    !w.steps.some((s) => s.guide === "借りた1" || s.guide === "借り元の数字"),
  );
  assert.ok(!w.cells.some((c) => c.slash !== undefined));
  const original = w.cells.filter((c) => c.label === "割られる数");

  const firstDifference = w.steps.find((s) => s.guide.endsWith("位の差"));
  const down = w.steps.find((s) => s.guide === "次の数字を下ろす");
  assert.equal(firstDifference.value, "7");
  assert.equal(down.value, "1");
  assert.equal(down.cell.row, firstDifference.cell.row);
  assert.equal(down.cell.col, firstDifference.cell.col + 1);
  assert.equal(down.related[0].col, down.cell.col);
  const products = w.steps.filter((s) => s.guide === "積の数字");
  assert.ok(original[0].row < products[0].cell.row);
  assert.ok(products[0].cell.row < firstDifference.cell.row);
  assert.ok(w.steps.indexOf(firstDifference) < w.steps.indexOf(down));
});
test("single-digit multiplication drops the repeated sum and migrates saved answers", async () => {
  const { upgradeSession } = await import("../src/session.ts");
  for (const nums of [
    ["66", "8"],
    ["24", "3"],
    ["0", "7"],
    ["12.3", "0.4"],
    ["0.1", "0.1"],
  ]) {
    const p = { op: 2, nums },
      w = worksheet(p),
      old = worksheet(p, { singleDigitSum: true });
    assert.ok(!w.steps.some((step) => step.phase === "sum"));
    assert.ok(!w.cells.some((cell) => cell.text === "＋"));
    assert.equal(w.lines.length, 1);
    const previous = {
      id: "legacy",
      index: 0,
      items: [
        {
          engineRevision: 3,
          p,
          values: old.steps.map((step) => step.value),
          at: old.steps.findIndex((step) => step.phase === "sum"),
          first: false,
          checked: false,
          hints: 1,
          revealed: false,
        },
      ],
    };
    const migrated = upgradeSession(previous);
    assert.ok(validSession(migrated));
    assert.deepEqual(
      migrated.items[0].values,
      w.steps.map((step) => step.value),
    );
    assert.equal(migrated.items[0].first, false);
    assert.equal(migrated.items[0].hints, 1);
    assert.deepEqual(upgradeSession(migrated), migrated);
    for (let at = 0; at < old.steps.length; at++) {
      const pending = structuredClone(previous);
      pending.items[0].at = at;
      pending.items[0].values = old.steps.map((step, index) =>
        index < at ? step.value : "",
      );
      const resumed = upgradeSession(pending);
      const kept = old.steps
        .map((step, index) => ({ step, index }))
        .filter(({ step }) => step.phase !== "sum");
      const next = kept.findIndex(({ index }) => index >= at);
      assert.ok(validSession(resumed));
      assert.equal(resumed.items[0].at, next < 0 ? w.steps.length - 1 : next);
      assert.deepEqual(
        resumed.items[0].values,
        kept.map(({ index }) => pending.items[0].values[index]),
      );
    }
  }
  const example = worksheet({ op: 2, nums: ["66", "8"] });
  assert.deepEqual(
    example.steps.map((step) => step.value),
    ["4", "8", "5", "2"],
  );
  assert.equal(example.result, "528");
});
test("220 divided by 6 follows 22-18, bring down 0, 40-36, remainder 4", () => {
  const w = worksheet({ op: 3, nums: ["220", "6"] });
  assert.equal(w.result, "36");
  assert.equal(w.remainder, 4);
  assert.deepEqual(
    w.steps.map((s) => s.value),
    ["3", "1", "8", "4", "0", "6", "3", "6", "4", "4"],
  );
  assert.equal(w.steps[3].cell.row, w.steps[4].cell.row);
  assert.equal(w.steps[4].cell.col, 2);
  assert.equal(w.steps[4].related[0].col, 2);
  assert.ok(
    !w.steps.some(
      (s) =>
        s.cell.annotation?.kind === "loan" ||
        s.cell.annotation?.kind === "reduced",
    ),
  );
  assert.equal(w.cells.find((c) => c.label === "余り").span, 2);
});
test("division reserves unused product, difference and remainder places without answers", () => {
  const w = worksheet({ op: 3, nums: ["1073", "38"] });
  assert.equal(w.result, "28");
  assert.equal(w.remainder, 9);
  assert.equal(w.steps.length, 14);
  for (const row of [6, 10, 13, 17]) {
    const right = row <= 10 ? 2 : 3;
    const digits = w.cells.filter(
      (c) => c.row === row && !c.point && c.text !== "−",
    );
    // The first difference row also contains the next dividend digit.
    for (let col = right - 2; col <= right; col++)
      assert.equal(digits.filter((c) => c.col === col).length, 1);
  }
  assert.ok(w.cells.find((c) => c.row === 6 && c.col === 0).placeholder);
  assert.ok(w.cells.find((c) => c.row === 10 && c.col === 0).placeholder);
  assert.equal(w.cells.find((c) => c.row === 6 && c.text === "−").col, -1);
  assert.equal(w.steps.at(-1).cell.col, 1);
  const dummy = w.cells.filter((c) => c.placeholder);
  assert.ok(dummy.length > 0);
  for (const c of dummy) {
    assert.equal(c.text, "");
    assert.equal(c.step, undefined);
    assert.ok(!w.steps.some((s) => s.cell === c || s.related.includes(c)));
  }
  for (const nums of [
    ["32", "38"],
    ["1073", "38"],
    ["304", "38"],
    ["1005", "5"],
    ["739.0", "5.0"],
  ]) {
    const sheet = worksheet({ op: 3, nums });
    const divisorWidth = nums[1].replace(".", "").replace(/^0+/, "").length;
    const products = sheet.lines.filter((l) => l.row !== sheet.bracket.row);
    for (const line of products) {
      assert.ok(line.right - line.left + 1 >= divisorWidth + 1);
      for (const row of [line.row - 1, line.row + 3])
        for (let col = line.left; col <= line.right; col++)
          assert.equal(
            sheet.cells.filter(
              (c) =>
                c.row === row && c.col === col && !c.point && !c.annotation,
            ).length,
            1,
          );
    }
  }
});
test("division visual notes anchor to their operands without adding main rows", () => {
  for (const nums of [
    ["220", "6"],
    ["201", "13"],
    ["1005", "5"],
    ["1000", "16"],
    ["1.2", "0.3"],
  ]) {
    const w = worksheet({ op: 3, nums });
    for (const c of w.cells.filter((c) => c.annotation)) {
      const anchor = w.cells.find(
        (other) =>
          !other.annotation &&
          other.row === c.annotation.row &&
          other.col === c.annotation.col &&
          !other.point,
      );
      assert.ok(anchor, JSON.stringify({ nums, c }));
    }
  }
});
test("decimal division starts with a separate normalized expression", () => {
  const w = worksheet({ op: 3, nums: ["739.0", "5.0"] });
  assert.equal(w.result, "147.8");
  assert.deepEqual(w.normalization, {
    dividend: "7390",
    divisor: "50",
    shift: 1,
  });
  assert.ok(!w.cells.some((c) => c.row === 0));
  assert.equal(
    w.steps
      .filter((s) => s.guide === "同じ倍率にした割られる数")
      .map((s) => s.value)
      .join(""),
    "7390",
  );
  assert.ok(
    w.cells
      .filter((c) => c.label === "補った0" || c.label === "補った小数点")
      .every((c) => c.revealAt > 0),
  );
  assert.ok(
    !w.steps.some((s) => s.guide === "借りた1" || s.guide === "借り元の数字"),
  );
});
test("division saved answers survive removal of borrow steps", async () => {
  const { upgradeSession } = await import("../src/session.ts");
  for (const nums of [
    ["220", "6"],
    ["739.0", "5.0"],
    ["1000", "16"],
  ]) {
    const p = { op: 3, nums },
      old = worksheet(p, { divisionBorrowNotes: true });
    const session = {
      id: "legacy",
      index: 0,
      items: [
        {
          engineRevision: 2,
          p,
          values: old.steps.map((s) => s.value),
          at: old.steps.length - 1,
          first: true,
          checked: true,
          hints: 0,
          revealed: false,
        },
      ],
    };
    const migrated = upgradeSession(session);
    assert.ok(validSession(migrated));
    assert.deepEqual(
      migrated.items[0].values,
      worksheet(p).steps.map((s) => s.value),
    );
    assert.equal(migrated.items[0].first, true);
    assert.deepEqual(upgradeSession(migrated), migrated);
  }
});
test("division includes every decimal point and digit column from the start", async () => {
  const { divisionLayout } = await import("../src/divisionLayout.ts");
  const w = worksheet({ op: 3, nums: ["739.0", "5.0"] });
  const layout = divisionLayout(w);
  const point = w.steps.findIndex((s) => s.guide === "商の小数点");
  assert.equal(layout.x(2) - layout.x(1), 44);
  assert.ok(layout.points.includes(w.steps[point].cell));
  assert.equal(
    layout.points.length,
    w.cells.filter((cell) => cell.point).length,
  );
});
test("carry notes share their digit's row without increasing row spacing", async () => {
  const { divisionLayout } = await import("../src/divisionLayout.ts");
  const p = { op: 3, nums: ["1000", "16"] },
    w = worksheet(p),
    e = entry(p);
  e.at = w.steps.findIndex((s) => s.cell.annotation?.kind === "carry");
  const layout = divisionLayout(w),
    note = layout.notes.find((c) => c.step === e.at);
  assert.ok(note);
  assert.ok(layout.rows.includes(note.annotation.row));
  assert.ok(layout.height >= layout.rows.length * 52);
  assert.equal(
    layout.y(note.annotation.row),
    layout.rows.indexOf(note.annotation.row) * 52,
  );
});
test("normalization moves divisor before dividend and preserves later answers", async () => {
  const { normalizationSteps, applyDecimalMove } =
    await import("../src/normalization.ts");
  const p = { op: 3, nums: ["739.0", "5.0"] },
    w = worksheet(p),
    e = entry(p),
    groups = normalizationSteps(w);
  assert.equal(applyDecimalMove(w, e, "dividend"), null);
  e.values[groups.count] = "9";
  const afterDivisor = { ...e, ...applyDecimalMove(w, e, "divisor") };
  assert.equal(afterDivisor.at, 2);
  assert.deepEqual(afterDivisor.values.slice(0, 2), ["5", "0"]);
  assert.ok(afterDivisor.values.slice(2, 6).every((v) => v === ""));
  const done = {
    ...afterDivisor,
    ...applyDecimalMove(w, afterDivisor, "dividend"),
  };
  assert.equal(done.at, 6);
  assert.deepEqual(done.values.slice(0, 6), ["5", "0", "7", "3", "9", "0"]);
  assert.equal(done.values[6], "9");
  assert.ok(validSession({ id: "test", index: 0, items: [done] }));
  const reset = { ...done, ...applyDecimalMove(w, done, "reset") };
  assert.equal(reset.at, 0);
  assert.ok(reset.values.slice(0, 6).every((v) => v === ""));
  assert.equal(reset.values[6], "9");
});
test("session IDs also work without secure-context randomUUID", async () => {
  const { createSessionId } = await import("../src/session.ts");
  const original = crypto.randomUUID;
  Object.defineProperty(crypto, "randomUUID", {
    value: undefined,
    configurable: true,
  });
  try {
    const ids = new Set(Array.from({ length: 100 }, () => createSessionId()));
    assert.equal(ids.size, 100);
    for (const id of ids)
      assert.match(
        id,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
  } finally {
    Object.defineProperty(crypto, "randomUUID", {
      value: original,
      configurable: true,
    });
  }
});
test("all arithmetic layouts use compact source rows and separate annotations", async () => {
  const { arithmeticLayout } = await import("../src/arithmeticLayout.ts");
  for (const p of [
    { op: 0, nums: ["46", "38"] },
    { op: 1, nums: ["100", "1"] },
    { op: 2, nums: ["99", "99"] },
  ]) {
    const w = worksheet(p);
    const layout = arithmeticLayout(w);
    assert.ok(layout.numbers.every((c) => !c.annotation));
    assert.ok(layout.notes.every((c) => c.annotation));
    assert.ok(layout.height >= layout.rows.length * 52);
    assert.equal(layout.x(0) - layout.x(-1), 44);
    assert.ok(layout.rows.length <= 5);
    if (p.op === 1)
      assert.equal(
        layout.notes.filter((c) => c.annotation.col === -1).length,
        2,
      );
    if (p.op === 2) {
      assert.deepEqual(
        layout.notes,
        w.cells.filter((c) => c.annotation),
      );
      assert.ok(layout.notes.some((c) => w.steps[c.step].phase === "sum"));
      assert.ok(layout.notes.some((c) => w.steps[c.step].phase !== "sum"));
    }
  }
});
test("multiplication leaves room for carry notes after the operand rule", async () => {
  const { arithmeticLayout } = await import("../src/arithmeticLayout.ts");
  const w = worksheet({ op: 2, nums: ["27", "13"] });
  const layout = arithmeticLayout(w);
  assert.ok(layout.y(4) - layout.y(1) >= 76);
  assert.ok(
    layout.notes.every(
      (note) => layout.y(note.annotation.row) - 12 > layout.y(1) + 51,
    ),
  );
});

test("initial written layouts contain every required answer and annotation", async () => {
  const { arithmeticLayout } = await import("../src/arithmeticLayout.ts");
  const { divisionLayout } = await import("../src/divisionLayout.ts");
  for (const [op, nums, , , fractional] of cases) {
    const w = worksheet({ op, nums, fractional });
    const layout = w.bracket ? divisionLayout(w) : arithmeticLayout(w);
    const rendered = [...layout.numbers, ...layout.points, ...layout.notes];
    for (const step of w.steps) assert.ok(rendered.includes(step.cell));
    assert.equal(new Set(rendered).size, rendered.length);
    assert.equal(rendered.length, w.cells.length - Number(!!w.bracket));
  }
});

test("source highlights select the current digits and the incoming carry", () => {
  const w = worksheet({ op: 2, nums: ["776", "46"] });
  const fixed = (row, col) =>
    w.cells.find(
      (c) => c.row === row && c.col === col && c.step === undefined && !c.point,
    );
  assert.equal(w.steps[2].hint, "7 × 6 ＋ 3 を計算しよう");
  assert.deepEqual(w.steps[2].related, [
    fixed(0, -1),
    fixed(1, 0),
    w.steps[0].cell,
  ]);
  assert.deepEqual(w.steps[3].related, w.steps[2].related);
  assert.deepEqual(w.steps[4].related, [
    fixed(0, -2),
    fixed(1, 0),
    w.steps[2].cell,
  ]);
  const a = worksheet({ op: 0, nums: ["46", "38"] });
  assert.deepEqual(
    a.steps[0].related.map((c) => c.text),
    ["6", "8"],
  );
  assert.deepEqual(a.steps[2].related, [
    a.cells.find((c) => c.row === 2 && c.col === -1 && !c.annotation),
    a.cells.find((c) => c.row === 3 && c.col === -1),
    a.steps[0].cell,
  ]);
  const final = w.steps.find((step) => step.phase === "sum");
  assert.ok(
    final.related.every(
      (c) => c.col === final.cell.col && c.step !== undefined,
    ),
  );
});
test("source highlights follow borrowing, division stages, remainder copies and decimal places", () => {
  const sub = worksheet({ op: 1, nums: ["302", "178"] });
  const donor = sub.cells.find(
    (c) => c.row === 2 && c.col === -2 && !c.annotation,
  );
  assert.deepEqual(sub.steps[1].related, [donor, sub.steps[0].cell]);
  assert.ok(sub.steps[3].related.includes(sub.steps[0].cell));
  assert.ok(
    sub.steps[3].related.some(
      (c) => c.row === 2 && c.col === -1 && !c.annotation,
    ),
  );
  const tens = sub.steps.find((s) => s.guide === "十の位の差");
  assert.equal(tens.related.length, 2);
  assert.ok(tens.related.some((c) => c.annotation?.kind === "reduced"));
  assert.ok(
    !tens.related.some((c) => c.row === 2 && c.col === -1 && !c.annotation),
  );
  const w = worksheet({ op: 3, nums: ["220", "6"] });
  const divisor = w.cells.find(
    (c) => c.text === "6" && c.label === "問題の数字",
  );
  const dividend = w.cells.filter((c) => c.label === "割られる数");
  assert.deepEqual(w.steps[0].related, [...dividend.slice(0, 2), divisor]);
  assert.deepEqual(w.steps[5].related, [
    w.steps[3].cell,
    w.steps[4].cell,
    divisor,
  ]);
  assert.deepEqual(w.steps[6].related, [divisor, w.steps[5].cell]);
  assert.deepEqual(w.steps[3].related, [
    ...dividend.slice(0, 2),
    w.steps[1].cell,
    w.steps[2].cell,
  ]);
  assert.deepEqual(w.steps.at(-1).related, [w.steps.at(-2).cell]);
  const long = worksheet({ op: 3, nums: ["201", "13"] });
  const product = long.steps.find((s) => s.guide === "積の数字");
  assert.equal(product.related[0].text, "3");
  assert.equal(product.related[1].label, "商を立てる");
  const decimal = worksheet({ op: 2, nums: ["12.3", "0.4"] });
  const point = decimal.steps.find((s) => s.guide === "積の小数点");
  assert.deepEqual(
    point.related.filter((c) => !c.point).map((c) => c.text),
    ["3", "4"],
  );
  assert.equal(point.related.filter((c) => c.point).length, 2);
  const divisionPoint = worksheet({
    op: 3,
    nums: ["1", "8"],
    fractional: true,
  }).steps.find((s) => s.guide === "商の小数点");
  assert.equal(divisionPoint.related.length, 1);
  assert.ok(divisionPoint.related[0].point);
  for (const p of [
    { op: 0, nums: ["99", "99", "99"] },
    { op: 1, nums: ["100", "1"] },
    { op: 2, nums: ["9999", "9999"] },
    { op: 2, nums: ["0.1", "0.1"] },
    { op: 3, nums: ["739.0", "5.0"] },
  ]) {
    const sheet = worksheet(p);
    for (const step of sheet.steps) {
      assert.equal(new Set(step.related).size, step.related.length);
      assert.ok(
        step.related.every((c) => sheet.cells.includes(c) && c !== step.cell),
      );
      if (
        !step.guide.includes("整数にした割る数") &&
        !step.guide.includes("同じ倍率にした割られる数")
      )
        assert.ok(step.related.length > 0);
    }
  }
});
