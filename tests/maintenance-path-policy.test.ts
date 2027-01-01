import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { redactPath, redactUrl } from "../src/index.ts";

const cases = JSON.parse(readFileSync(new URL("./fixtures/address-cases.json", import.meta.url), "utf8")) as Array<{
  id: string; input: { kind: string; value: string }; expected: string;
}>;
test("the complete shared address inventory is present", () => assert.equal(cases.length, 87));
for (const row of cases) {
  test(`shared address ${row.id}`, () => {
    const redact = row.input.kind === "url" ? redactUrl : redactPath;
    assert.equal(redact(row.input.value), row.expected);
    assert.equal(redact(row.expected), row.expected);
  });
}
