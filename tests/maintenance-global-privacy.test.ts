import test from "node:test";
import assert from "node:assert/strict";
import { configFromScript } from "../src/global.ts";

test("script configuration forwards the explicit address privacy settings", () => {
  const attrs: Record<string, string> = { "data-site": "example", "data-endpoint": "https://collector.example.com",
    "data-redact-paths": "false", "data-exclude-paths": "/reset-password/*, /invites/*" };
  const config = configFromScript({ getAttribute: (key: string) => attrs[key] ?? null } as HTMLScriptElement);
  assert.equal(config?.redactPaths, false);
  assert.deepEqual(config?.excludePaths, ["/reset-password/*", "/invites/*"]);
});
