/** The shared path policy. No URL normalization or runtime dependency. */
export const SECRET_WORDS: readonly string[] = [
  "accept", "accept-invitation", "accept-invite", "account-recovery", "activate",
  "activation", "change-password", "claim", "confirm", "confirm-email",
  "confirmation", "create-password", "email-confirmation", "email-verification",
  "forgot-password", "invitation", "invitations", "invite", "invites", "join",
  "login-link", "magic", "magic-link", "new-password", "opt-out", "otp", "password",
  "password-reset", "password-reset-confirm", "passwordless", "recover", "recovery",
  "reset", "reset-password", "secret", "secrets", "set-password", "share", "shared",
  "sign-in-link", "signed", "token", "tokens", "unsubscribe", "verification",
  "verify", "verify-email",
];
const PLAIN = new Set(["create", "done", "edit", "email", "expired", "new", "sent", "success"]);
const secret = new Set(SECRET_WORDS.map(word));
export type PathRedaction = boolean | ((path: string) => string);

function word(text: string): string {
  return text.replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(/\.[a-z]{2,5}(?![\s\S])/, "").replace(/[-_]/g, "");
}

/** Decode up to three ASCII layers for classification; retain ordinary spelling. */
function decode(segment: string): string {
  for (let i = 0; i < 3; i++) {
    const next = segment.replace(/%([0-7][0-9a-f])/gi, (_all, byte: string) => String.fromCharCode(Number.parseInt(byte, 16)));
    if (next === segment) break;
    segment = next;
  }
  return segment.replace(/%[89a-f][0-9a-f]/gi, "-");
}

function placeholder(part: string): boolean {
  return /^(?::[A-Za-z_][A-Za-z0-9_]{0,31}|\{[A-Za-z_][A-Za-z0-9_:?]{0,31}\}|\[[.A-Za-z_][.A-Za-z0-9_]{0,31}\])(?![\s\S])/.test(part);
}

function looksSecret(part: string): boolean {
  if (part.includes("@") || /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/i.test(part)) return true;
  let length = 0, pairs = 0, changes = 0;
  for (const run of part.split(/[^A-Za-z0-9]+/)) {
    if (!run) continue;
    if (run.length >= 16 && /\d/.test(run) && /[A-Za-z]/.test(run)) return true;
    length += run.length;
    pairs += run.length - 1;
    for (let i = 1; i < run.length; i++) {
      const kind = (c: string) => c <= "9" ? 0 : c <= "Z" ? 1 : 2;
      const before = kind(run[i - 1]!), now = kind(run[i]!);
      if (before !== now && !(before === 1 && now === 2)) changes++;
    }
  }
  return length >= 12 && changes * 4 >= pairs;
}

/** Redact a pathname or route pattern, preserving its separators and placeholders. */
export function redactPath(path: string, secretWords: readonly string[] = SECRET_WORDS): string {
  const words = secretWords === SECRET_WORDS ? secret : new Set(secretWords.map(word));
  let after = false;
  return path.split("/").map((segment) => {
    let sensitive = false;
    for (const part of decode(segment).split("/")) {
      if (!part || placeholder(part)) continue;
      const name = word(part);
      if (words.has(name)) after = true;
      else if (after ? !PLAIN.has(name) : looksSecret(part)) sensitive = true;
    }
    return sensitive ? ":token" : segment;
  }).join("/");
}

/** Strip URL credentials/query/fragment and apply the path rule without reformatting. */
export function redactUrl(url: string, redact: (path: string) => string = redactPath): string {
  const cut = url.search(/[?#]/);
  if (cut !== -1) url = url.slice(0, cut);
  const match = /^((?:[a-z][a-z0-9+.-]*:)?\/\/)(?:[^/]*@)?([^/]*)([\s\S]*)$/i.exec(url);
  return match ? match[1]! + match[2]! + redact(match[3]!) : redact(url);
}

/** Exact path or prefix through the first `*`, which matches the rest of the address. */
export function isPathExcluded(path: string, patterns: readonly string[] = []): boolean {
  const normalize = (value: string): string => {
    let end = value.length;
    while (end > 1 && value[end - 1] === "/") end--;
    return value.slice(0, end).toLowerCase();
  };
  const decoded = (value: string): string => {
    for (let i = 0; i < 3; i++) {
      let next: string;
      try { next = decodeURIComponent(value); } catch { next = decode(value); }
      if (next === value) break;
      value = next;
    }
    return normalize(value);
  };
  const paths = [normalize(path), decoded(path)];
  return patterns.some((pattern) => {
    return [normalize(pattern), decoded(pattern)].some((p) => {
      const star = p.indexOf("*");
      return paths.some((path) => star === -1 ? path === p
        : path.startsWith(p.slice(0, star)) || path === normalize(p.slice(0, star)));
    });
  });
}
