import test from "node:test";
import assert from "node:assert/strict";
import { createCollector } from "../src/collector.ts";
import type { Collector } from "../src/types.ts";

class Target {
  listeners = new Map<string, Array<(event: any) => void>>();
  addEventListener(type: string, callback: (event: any) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]); }
  removeEventListener(type: string, callback: (event: any) => void) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item !== callback)); }
  fire(type: string, event: any = {}) { for (const callback of this.listeners.get(type) ?? []) callback(event); }
}

function browser(path: string, referrer = "") {
  const sent: any[] = [];
  const doc = Object.assign(new Target(), { visibilityState: "visible", referrer,
    documentElement: { scrollHeight: 2000, clientHeight: 1000, scrollTop: 500 } });
  const win = Object.assign(new Target(), { innerWidth: 1024, innerHeight: 768, scrollY: 500 });
  const loc = { pathname: path, search: "", hash: "", href: "https://example.com" + path };
  let clock = 10000;
  let collector: Collector | undefined;
  const original = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ document: doc, window: win, location: loc, Blob: undefined,
    navigator: { sendBeacon(_url: string, body: string) { sent.push(JSON.parse(body)); return true; } } })) {
    original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  return { doc, win, loc, sent, advance() { clock += 1000; },
    start(extra: Record<string, unknown> = {}) {
      const options = { siteKey: "example", endpoint: "https://collector.example.com/heuristics", consent: true,
        track: { agent: false }, viewDelayMs: 0, flushMs: 60000, now: () => clock, ...extra };
      collector = createCollector(options);
      collector.start();
      return collector;
    },
    close() {
      collector?.stop();
      for (const [key, value] of original) {
        if (value) Object.defineProperty(globalThis, key, value);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test("all emitted legacy event families redact their address", () => {
  const b = browser("/reset-password/example-code");
  try {
    const c = b.start({ collect: "research" });
    b.doc.fire("click", { target: null, clientX: 20, clientY: 30 });
    b.win.fire("scroll");
    b.win.fire("pointermove", { clientX: 20, clientY: 30 });
    b.advance();
    c.stop();
    const events = b.sent.flatMap((batch) => batch.events);
    assert.ok(events.length >= 5);
    assert.ok(events.every((event) => event.path === "/reset-password/:token"));
    assert.ok(!JSON.stringify(b.sent).includes("example-code"));
  } finally { b.close(); }
});

test("referrers redact credentials query fragment and path", () => {
  const b = browser("/about", "https://example:example@example.com/reset-password/referrer-code?q=example#example");
  try {
    b.start().flush();
    assert.equal(b.sent[0]?.context?.referrer, "https://example.com/reset-password/:token");
  } finally { b.close(); }
});

test("excluded pages send no batch and exclusion is checked again at flush", () => {
  const b = browser("/about");
  try {
    const c = b.start({ excludePaths: ["/reset-password/*"] });
    b.loc.pathname = "/reset-password/example-code";
    c.flush();
    c.stop();
    assert.equal(b.sent.length, 0);
  } finally { b.close(); }
});

test("a throwing host policy never falls back to raw addresses", () => {
  const b = browser("/reset-password/example-code");
  try {
    const c = b.start({ redactPaths() { throw new Error("example policy failure"); } });
    c.flush();
    c.stop();
    assert.equal(b.sent.length, 0);
  } finally { b.close(); }
});

test("the host can deliberately preserve its old address behavior", () => {
  const b = browser("/reset-password/example-code");
  try {
    b.start({ redactPaths: false }).flush();
    assert.equal(b.sent[0].events[0].path, "/reset-password/example-code");
  } finally { b.close(); }
});
