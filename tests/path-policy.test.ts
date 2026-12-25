import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as api from "../src/index.ts";

const cases = JSON.parse(readFileSync(new URL("./fixtures/path-cases.json", import.meta.url), "utf8")) as {
  paths: Array<{ in: string; out: string }>;
  urls: Array<{ in: string; out: string }>;
};
const redactors = api as unknown as { redactPath(path: string): string; redactUrl(url: string): string };
for (const [i, row] of cases.paths.entries()) {
  test(`path policy reference ${i + 1}`, () => {
    assert.equal(redactors.redactPath(row.in), row.out);
    assert.equal(redactors.redactPath(row.out), row.out);
  });
}
for (const [i, row] of cases.urls.entries()) {
  test(`URL policy reference ${i + 1}`, () => {
    assert.equal(redactors.redactUrl(row.in), row.out);
    assert.equal(redactors.redactUrl(row.out), row.out);
  });
}
