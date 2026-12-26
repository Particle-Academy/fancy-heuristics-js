import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  formatSummary,
  listSuites,
  loadSuite,
  runTable,
  suiteVersion,
  type ConformanceCase,
} from "@particle-academy/fancy-conformance";
import * as sdk from "../src/index.ts";
import { h, type FakeElement } from "./dom.ts";

/**
 * The shared tables this browser collector answers to. The address table is run
 * by the PHP and Python servers too, so a rule the three disagree on is a red
 * row on one side. Read from the INSTALLED package, never a sibling checkout.
 *
 * The collector table's five "browser" rows run the real createCollector over
 * the small DOM shims below, not in a browser: this package has no browser
 * runner. They prove what is put on the wire, not how a browser delivers it.
 */

/** Moved deliberately, with the range in package.json. A pin that follows disk asserts nothing. */
const PINNED_SUITE_VERSION = "0.70.0";

type Any = any; // rows are JSON

/** Suite ids are spelled out, so a reader (or a tool) can see which suites this package runs. */
const SUITES: Record<string, { rows: number; run: (input: Any) => unknown }> = {
  "heuristics/collector": { rows: 17, run: collector },
  "heuristics/paths": { rows: 87, run: address },
};

function address(input: Any): string {
  if (input.kind === "path") return sdk.redactPath(input.value);
  if (input.kind === "url") return sdk.redactUrl(input.value);
  throw new Error(`unknown address kind ${String(input.kind)}`);
}

function collector(input: Any): unknown {
  switch (input.operation) {
    case "builder":
      return builder(input);
    case "buffer":
      return buffer(input);
    case "browser":
      return browser(input);
  }
  throw new Error(`unknown operation ${String(input.operation)}`);
}

function nonempty(id: unknown): asserts id is string {
  assert.ok(typeof id === "string" && id.length > 0, "a generated id must be a nonempty string");
}

function builder(input: Any): unknown {
  const value = (sdk as Any)[input.builder](...input.args);
  if (input.builder === "buildEvent") {
    nonempty(value.eventId);
    value.eventId = "<generated-id>";
  }
  return value;
}

function buffer(input: Any): unknown {
  const raw: string[] = [];
  const attempts: Any[] = [];
  const names = new Map<string, string>();
  const buf = new sdk.EventBuffer({
    siteKey: "site-a",
    endpoint: "https://ingest.example/heuristics/",
    sessionId: "session-a",
    context: { lang: "en" },
    now: () => input.now,
    send: (url, body) => {
      const batch = JSON.parse(body);
      nonempty(batch.batchId);
      if (!names.has(batch.batchId)) names.set(batch.batchId, `<batch-${names.size + 1}>`);
      raw.push(body);
      attempts.push({ url, ...batch, batchId: names.get(batch.batchId) });
      assert.ok(raw.length <= input.sendResults.length, "more sends than the row declares");
      return input.sendResults[raw.length - 1];
    },
  });
  for (const event of input.events) {
    buf.add(event);
    buf.flush();
  }
  input.sendResults.forEach((sent: boolean, i: number) => {
    if (!sent) assert.equal(raw[i + 1], raw[i], "a retry must send the same bytes");
  });
  assert.equal(raw.length, input.sendResults.length);
  return { attempts };
}

type Listener = (e: unknown) => void;

class FakeTarget {
  private listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(fn));
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  fire(type: string, event: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
}

async function browser(input: Any): Promise<unknown> {
  const doc = Object.assign(new FakeTarget(), {
    visibilityState: "visible",
    title: input.title ?? "Fixture",
    referrer: "",
    documentElement: { scrollHeight: 800, clientHeight: 800, scrollTop: 0 },
  });
  const win = Object.assign(new FakeTarget(), { innerWidth: 1280, innerHeight: 800, scrollY: 0 });
  const store = new Map<string, string>();
  const beacons: Blob[] = [];
  const warnings: string[] = [];

  const button = h("button", input.buttonName ? { "aria-label": input.buttonName } : {}, "Button");
  const field = h("input", { type: "password", value: "input-sentinel" });
  h("div", {}, "container-sentinel", field);
  const click = (target: FakeElement): void => doc.fire("click", { target, clientX: 1, clientY: 1 });

  const shims: Record<string, unknown> = {
    document: doc,
    window: win,
    location: { pathname: "/fixture", search: "", href: "https://site.example/fixture" },
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
    navigator: {
      language: "en",
      sendBeacon: (url: string, body: Blob) => {
        assert.equal(url, "https://ingest.example/heuristics/collect");
        beacons.push(body);
        return true;
      },
    },
    fetch: () => {
      throw new Error("unexpected fetch fallback");
    },
  };
  const g = globalThis as Any;
  const saved = Object.keys(shims).map((k) => [k, Object.getOwnPropertyDescriptor(g, k)] as const);
  const { warn, error } = console;

  try {
    for (const [k, value] of Object.entries(shims)) {
      Object.defineProperty(g, k, { value, configurable: true, writable: true });
    }
    console.warn = (...args: unknown[]) => void warnings.push(args.join(" "));
    console.error = (...args: unknown[]) => void warnings.push(`error: ${args.join(" ")}`);

    const c = sdk.createCollector({
      siteKey: "site-a",
      endpoint: "https://ingest.example/heuristics",
      now: () => 1717000000000,
      spa: false,
      track: {
        pageview: true,
        click: input.actions.some((a: string) => a.startsWith("click")),
        dwell: false,
        scroll: false,
        pointer: false,
        agent: false,
      },
      ...(input.consent === "absent" ? {} : { consent: input.consent }),
    });
    const actions: Record<string, () => void> = {
      start: () => c.start(),
      flush: () => c.flush(),
      stop: () => c.stop(),
      deny: () => c.setConsent(false),
      click: () => click(button),
      clickInput: () => click(field),
    };
    try {
      for (const action of input.actions) {
        const act = actions[action];
        assert.ok(act, `unknown action ${action}`);
        act();
      }
    } finally {
      c.stop(); // never leave the flush interval running
    }
  } finally {
    Object.assign(console, { warn, error });
    for (const [k, descriptor] of saved) {
      if (descriptor) Object.defineProperty(g, k, descriptor);
      else delete g[k];
    }
  }

  // The missing-consent warning is expected exactly there, and nothing else is.
  assert.equal(warnings.length, input.consent === "absent" ? 1 : 0, warnings.join("\n"));
  for (const w of warnings) assert.match(w, /^\[fancy-heuristics\] No `consent` option/);

  const bodies = await Promise.all(beacons.map((b) => b.text()));
  const ids = new Set<string>();
  const events: unknown[] = [];
  for (const body of bodies) {
    assert.ok(!body.includes("input-sentinel") && !body.includes("container-sentinel"), "page text was sent");
    const batch = JSON.parse(body);
    nonempty(batch.batchId);
    for (const e of batch.events) {
      nonempty(e.eventId);
      assert.ok(!ids.has(e.eventId), "event ids must be unique");
      ids.add(e.eventId);
      events.push({
        name: e.name,
        kind: e.kind,
        actor: e.actor,
        path: e.path,
        ...(e.name === "ui.view" ? { title: e.title } : { targetName: e.target?.name ?? null }),
      });
    }
  }
  return { events };
}

test("runs the pinned conformance version", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.devDependencies["@particle-academy/fancy-conformance"], `^${PINNED_SUITE_VERSION}`);
  assert.equal(suiteVersion(), PINNED_SUITE_VERSION);
});

test("every other suite of this contract says why Node is exempt", () => {
  // A new suite that applies to Node fails here until it is added to SUITES.
  for (const suite of listSuites().filter((s) => s.startsWith("heuristics/") && !(s in SUITES))) {
    for (const c of loadSuite(suite).cases) {
      assert.ok(c.skip?.node, `${suite}/${c.id} applies to Node and is not run`);
    }
  }
});

for (const [suite, { rows, run }] of Object.entries(SUITES)) {
  test(`agrees with ${suite}`, async () => {
    // runTable is synchronous and a browser row is not, so every row is
    // answered first. A row that throws must fail as that row.
    const answers = new Map<string, () => unknown>();
    for (const c of loadSuite(suite).cases as ConformanceCase[]) {
      try {
        const value = await run(structuredClone(c.input));
        answers.set(c.id, () => value);
      } catch (e) {
        answers.set(c.id, () => {
          throw e;
        });
      }
    }
    const summary = runTable(suite, (c) => answers.get(c.id)!(), { language: "node" });
    console.info(formatSummary(summary)); // pass or fail: silence reads as coverage
    assert.ok(summary.ok, formatSummary(summary));
    assert.equal(summary.passed, rows);
    assert.equal(summary.skipped, 0);
  });
}
