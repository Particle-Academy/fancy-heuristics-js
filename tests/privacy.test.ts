import test from "node:test";
import assert from "node:assert/strict";
import { createCollector } from "../src/collector.ts";
import type { CollectBatchV2, Collector, CollectorOptions } from "../src/types.ts";

function browser(initial: string, referrer = "") {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", title: "Example", referrer,
    documentElement: { scrollHeight: 2000, clientHeight: 1000, scrollTop: 0 } });
  const win = Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 800, scrollY: 1000 });
  const loc = { pathname: initial, search: "", hostname: "example.com", href: `https://example.com${initial}` };
  const history = { pushState(_state: unknown, _title: string, path: string) { loc.pathname = path; loc.href = `https://example.com${path}`; } };
  const sent: CollectBatchV2[] = [];
  let refuse = false;
  let attempts = 0;
  const storage = new Map<string, string>();
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const globals = { document: doc, window: win, location: loc, history, Blob: undefined,
    sessionStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    navigator: { sendBeacon(_url: string, body: string) { attempts++; if (refuse) return false; sent.push(JSON.parse(body)); return true; } }, fetch: undefined };
  for (const [key, value] of Object.entries(globals)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  let clock = 10_000;
  let c: Collector | undefined;
  return { doc, win, loc, history, sent,
    events: () => sent.flatMap((batch) => batch.events),
    attempts: () => attempts,
    refuse(value: boolean) { refuse = value; },
    advance(ms: number) { clock += ms; },
    collector(options: Partial<CollectorOptions> & Record<string, unknown> = {}) {
      c = createCollector({ siteKey: "example", endpoint: "https://collector.example.com/heuristics", consent: true,
        track: { agent: false }, viewDelayMs: 0, flushMs: 60_000, now: () => clock, ...options });
      return c;
    },
    close() {
      c?.stop();
      for (const [key, original] of originals) {
        if (original) Object.defineProperty(globalThis, key, original);
        else Reflect.deleteProperty(globalThis, key);
      }
    } };
}

test("all event families and host route patterns are redacted before transmission", () => {
  const b = browser("/reset-password/made-up-code");
  try {
    const c = b.collector({ collect: "research", route: () => ({ pattern: b.loc.pathname, name: "reset" }) });
    c.start();
    b.doc.dispatchEvent(new Event("click"));
    b.win.dispatchEvent(new Event("scroll"));
    b.win.dispatchEvent(new Event("pointermove"));
    c.track("agent.act", { actor: "agent" });
    b.advance(1000);
    c.stop();
    const events = b.events();
    for (const name of ["ui.view", "ui.activate", "engage.scroll", "pointer.sample", "engage.time", "agent.act"]) {
      assert.ok(events.some((event) => event.name === name), name);
    }
    assert.ok(events.every((event) => event.path === "/reset-password/:token"));
    assert.equal(events.find((event) => event.name === "ui.view")?.route?.pattern, "/reset-password/:token");
    assert.ok(!JSON.stringify(b.sent).includes("made-up-code"));
  } finally { b.close(); }
});

test("referrers lose credentials, query, fragment and secret path parts", () => {
  const b = browser("/next", "https://user:pass@example.com/reset-password/referrer-code?key=example-secret#example-fragment");
  try {
    const c = b.collector(); c.start(); c.flush();
    assert.equal(b.sent[0]?.context?.referrer, "https://example.com/reset-password/:token");
    assert.ok(!JSON.stringify(b.sent).includes("referrer-code"));
    assert.ok(!JSON.stringify(b.sent).includes("example-secret"));
  } finally { b.close(); }
});

test("two distinct real token paths remain two views even when their redacted paths coincide", () => {
  const b = browser("/reset-password/first-code");
  try {
    const c = b.collector({ spa: false }); c.start();
    b.loc.pathname = "/reset-password/second-code";
    c.view(); c.flush();
    const views = b.events().filter((event) => event.name === "ui.view");
    assert.equal(views.length, 2);
    assert.deepEqual(views.map((event) => event.path), ["/reset-password/:token", "/reset-password/:token"]);
  } finally { b.close(); }
});

test("custom redaction replaces the path rule for paths, patterns and the referrer path", () => {
  const b = browser("/custom/first", "https://example.com/custom/second?private=example");
  try {
    const c = b.collector({ redactPaths: () => "/custom-hidden", route: () => ({ pattern: "/custom/third" }) });
    c.start(); c.flush();
    assert.equal(b.events()[0]?.path, "/custom-hidden");
    assert.equal(b.events()[0]?.route?.pattern, "/custom-hidden");
    assert.equal(b.sent[0]?.context?.referrer, "https://example.com/custom-hidden");
  } finally { b.close(); }
});

test("explicit false keeps raw paths and referrers", () => {
  const raw = "https://example.com/reset-password/referrer-code?raw=yes";
  const b = browser("/reset-password/page-code", raw);
  try {
    const c = b.collector({ redactPaths: false }); c.start(); c.flush();
    assert.equal(b.events()[0]?.path, "/reset-password/page-code");
    assert.equal(b.sent[0]?.context?.referrer, raw);
  } finally { b.close(); }
});

test("a throwing path or route-pattern redactor drops the affected event without a raw fallback", () => {
  for (const route of [false, true]) {
    const b = browser(route ? "/ordinary" : "/reset-password/code");
    try {
      const c = b.collector({ redactPaths: (path: string) => { if (path.includes("code")) throw new Error("private policy"); return path; },
        route: () => ({ pattern: "/reset-password/code" }) });
      c.start(); c.flush();
      assert.equal(b.attempts(), 0);
    } finally { b.close(); }
  }
});

test("a throwing referrer redactor sends no batch", () => {
  const b = browser("/ordinary", "https://example.com/referrer-code");
  try {
    const c = b.collector({ redactPaths: (path: string) => { if (path.includes("referrer-code")) throw new Error("private policy"); return path; } });
    c.start(); c.flush();
    assert.equal(b.attempts(), 0);
  } finally { b.close(); }
});

test("excluded pages suppress manual, timer, unload and stop flushes, including pending retries", () => {
  const b = browser("/ordinary");
  try {
    const c = b.collector({ excludePaths: ["/reset-password/*"] }); c.start();
    b.refuse(true); c.flush();
    const before = b.attempts();
    b.loc.pathname = "/reset-password/excluded-code";
    c.view(); c.track("agent.act"); c.flush();
    b.win.dispatchEvent(new Event("pagehide")); c.stop();
    assert.equal(b.attempts(), before);
    b.refuse(false); b.loc.pathname = "/after";
    c.start(); c.flush();
    assert.ok(!JSON.stringify(b.sent).includes("excluded-code"));
  } finally { b.close(); }
});

test("an excluded initial page emits nothing, and collection resumes after SPA navigation", () => {
  const b = browser("/private/one");
  try {
    const c = b.collector({ excludePaths: ["/private/*"], spa: false }); c.start(); c.track("agent.act"); c.flush();
    b.advance(1000); b.loc.pathname = "/allowed"; c.view(); c.flush();
    assert.equal(b.events().filter((event) => event.name === "ui.view").length, 1);
    assert.ok(b.events().every((event) => event.path === "/allowed"));
  } finally { b.close(); }
});

test("exclusions stay effective when redaction is disabled and literal exclusions are exact", () => {
  const b = browser("/private");
  try {
    const c = b.collector({ excludePaths: ["/private"], redactPaths: false, spa: false }); c.start(); c.flush();
    assert.equal(b.attempts(), 0);
    b.loc.pathname = "/private-allowed"; c.view(); c.flush();
    assert.equal(b.events()[0]?.path, "/private-allowed");
  } finally { b.close(); }
});

test("an excluded referrer keeps only its origin for any host and every redaction option", () => {
  for (const enabled of [true, false, (path: string) => { if (path.includes("private")) throw new Error("must not use custom policy here"); return path; }]) {
    for (const origin of ["https://example.com", "https://other.example.com:8443"]) {
    const b = browser("/ordinary", origin + "/private/opaque-lowercase-code?secret=example#example");
    try {
      const c = b.collector({ redactPaths: enabled, excludePaths: ["/private/*"] }); c.start(); c.flush();
      assert.equal(b.events()[0]?.path, "/ordinary");
      assert.equal(b.sent[0]?.context?.referrer, origin + "/");
      assert.ok(!JSON.stringify(b.sent).includes("opaque-lowercase-code"));
    } finally { b.close(); }
    }
  }
});

test("ASCII-encoded excluded prefixes cannot send", () => {
  const b = browser("/%70rivate%2Fopaque-code");
  try {
    const c = b.collector({ excludePaths: ["/private/*"] }); c.start(); c.flush();
    assert.equal(b.attempts(), 0);
  } finally { b.close(); }
});

test("exclusions ignore case and trailing slash, cover wildcard roots, and accept raw or encoded patterns", () => {
  for (const [path, pattern] of [["/PRIVATE/", "/private/*"], ["/private", "/PRIVATE/"],
    ["/private/code", "/%70RIVATE/*"], ["/%70rivate%2Fcode", "/PRIVATE/*"]]) {
    const b = browser(path!);
    try { const c = b.collector({ excludePaths: [pattern!] }); c.start(); c.flush(); assert.equal(b.attempts(), 0, `${path} ${pattern}`); }
    finally { b.close(); }
  }
});
