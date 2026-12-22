/**
 * Who opened the memory page.
 *
 * Home Assistant shows the page through the Supervisor's ingress, which signs
 * people in and passes on who they are in X-Remote-User-* headers. Those
 * headers mean something only when the Supervisor sent them, so the page
 * listens on a port of its own and answers nothing but the Supervisor's
 * address. The Supervisor replaces any such header a browser sends, in every
 * letter case, since 2026.10.3, and adds the user's groups since 2026.10.4.
 * With an older one the page shows only what everyone in the house may see.
 */

/** The address ingress requests come from on Home Assistant's internal network. */
export const SUPERVISOR_ADDRESS = "172.30.32.2";

/** The first Supervisor whose user headers can be trusted, groups included. */
export const TRUSTED_SUPERVISOR = "2026.10.4";

/** How long to wait before asking an older Supervisor again. */
const RECHECK_MS = 10 * 60 * 1000;

/** How long to wait before asking again a Supervisor that didn't answer. */
const RETRY_MS = 30 * 1000;

/** The Supervisor's version could not be read: who is looking is not known. */
export class SupervisorUnknown extends Error {}

export interface Viewer {
  /** Their Home Assistant user id; missing when the Supervisor can't be trusted with it. */
  userId?: string;
  name?: string;
  admin: boolean;
  /** May look but not change anything: a read-only user, or headers that don't add up. */
  readOnly: boolean;
}

/** Headers as Node keeps them apart (`req.headersDistinct`), so a repeated one shows. */
export type DistinctHeaders = NodeJS.Dict<string[]>;

/** Home Assistant's user ids. */
const USER_ID = /^[0-9a-f]{32}$/;

export function fromSupervisor(remoteAddress: string | undefined): boolean {
  return remoteAddress === SUPERVISOR_ADDRESS || remoteAddress === `::ffff:${SUPERVISOR_ADDRESS}`;
}

/** True when `version` is `minimum` or later; false for anything unreadable. */
export function atLeast(version: string, minimum: string): boolean {
  const parts = (v: string) => v.match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  const have = parts(version);
  const need = parts(minimum)!;
  if (!have) return false;
  for (let i = 0; i < 3; i++) {
    if (have[i] !== need[i]) return have[i] > need[i];
  }
  return true;
}

/** A header sent exactly once; a repeated one can't be told apart from a forged one. */
function header(headers: DistinctHeaders, name: string): string | undefined {
  const values = headers[name];
  if (values?.length !== 1) return undefined;
  const text = values[0].trim();
  return text ? text : undefined;
}

/**
 * Who is looking. Without a Supervisor that can be trusted nobody is anybody,
 * and everyone may change the household memory, as with Home Assistant's own
 * assistant. With one, only an administrator or an ordinary user may change
 * anything, and anything unexpected in the headers leaves the page read-only.
 */
export function viewerOf(headers: DistinctHeaders, trusted: boolean): Viewer {
  if (!trusted) return { admin: false, readOnly: false };
  const userId = header(headers, "x-remote-user-id");
  if (!userId || !USER_ID.test(userId)) return { admin: false, readOnly: true };
  const groups = (header(headers, "x-remote-user-groups") ?? "").split(",").map((g) => g.trim());
  const admin = groups.includes("system-admin");
  return {
    userId,
    name: header(headers, "x-remote-user-display-name") ?? header(headers, "x-remote-user-name"),
    admin,
    readOnly: !admin && !groups.includes("system-users"),
  };
}

/**
 * Whether the running Supervisor's headers can be trusted. Asks once, and again
 * after a while as long as the answer is no, since the Supervisor updates itself.
 * Rejects with `SupervisorUnknown` while it can't be asked, so the page can turn
 * read-only rather than treat everyone as the older Supervisor's anyone.
 */
export function supervisorCheck(version: () => Promise<string | null>): () => Promise<boolean> {
  let answer: "trusted" | "older" | "unknown" | undefined;
  let askedAt = -Infinity;
  let asking: Promise<boolean> | undefined;
  return async () => {
    if (answer === "trusted") return true;
    const wait = answer === "unknown" ? RETRY_MS : RECHECK_MS;
    if (answer !== undefined && Date.now() - askedAt < wait) {
      if (answer === "unknown") throw new SupervisorUnknown();
      return false;
    }
    asking ??= version()
      .catch(() => null)
      .then((v) => {
        answer = v === null ? "unknown" : atLeast(v, TRUSTED_SUPERVISOR) ? "trusted" : "older";
        if (answer === "older") {
          console.log(`[page] Supervisor ${v}: the memory page shows the household memory only`);
        }
        if (answer === "unknown") throw new SupervisorUnknown();
        return answer === "trusted";
      })
      .finally(() => {
        askedAt = Date.now();
        asking = undefined;
      });
    return asking;
  };
}

/** Asks the Supervisor for its version, with the add-on's own token. */
export async function supervisorVersion(token: string): Promise<string | null> {
  const response = await fetch("http://supervisor/supervisor/info", {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { data?: { version?: unknown } };
  return typeof body.data?.version === "string" ? body.data.version : null;
}
