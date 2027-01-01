"use server";

const MAKE_BASE = "https://eu2.make.com/api/v2";
const TEAM_ID = 2635400;
const TIMEOUT_MS = 10_000;

type Queue = { hookId: number; name: string };
export type QueueInfo = Queue & { queue: number | null };

// Used only when the folder lookup fails, so the button still works mid-incident.
// Keep in sync with the production folders in Make.
const FALLBACK_QUEUES: Queue[] = [
  { hookId: 3702983, name: "בוט הפצה · Telegram → WhatsApp" },
  { hookId: 4217887, name: "בוט הפצה · Telegram → Telegram" },
  { hookId: 4217894, name: "בוט תרגום" },
  { hookId: 4103251, name: "בוט דוברויות" },
];

function hooksToken(): string {
  const t = process.env.MAKE_HOOKS_TOKEN;
  if (!t) throw new Error("MAKE_HOOKS_TOKEN not configured");
  return t;
}

// "non-production" and "pre-production" folders are not production.
function isProductionFolder(name: string): boolean {
  return (
    /production/i.test(name) &&
    !/\b(non|not|pre)[\s_-]*production/i.test(name) &&
    !/system/i.test(name)
  );
}

// The queues to clear: every webhook-triggered scenario in a Make folder whose
// name contains "production". The SYSTEM folder is skipped: its webhook feeds
// this dashboard, not a news channel, so a backlog there releases nothing stale.
async function discoverQueues(): Promise<Queue[]> {
  const t = process.env.MAKE_API_TOKEN;
  if (!t) throw new Error("MAKE_API_TOKEN not configured");
  const headers = { Authorization: `Token ${t}` };
  const [foldersRes, scenariosRes] = await Promise.all([
    fetch(`${MAKE_BASE}/scenarios-folders?teamId=${TEAM_ID}`, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }),
    fetch(
      `${MAKE_BASE}/scenarios?teamId=${TEAM_ID}&pg%5Blimit%5D=500` +
        `&cols%5B%5D=id&cols%5B%5D=name&cols%5B%5D=folderId&cols%5B%5D=hookId`,
      { headers, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) }
    ),
  ]);
  if (!foldersRes.ok || !scenariosRes.ok) {
    throw new Error(`Make ${foldersRes.status}/${scenariosRes.status}`);
  }

  const folders: { id: number; name: string }[] =
    (await foldersRes.json())?.scenariosFolders ?? [];
  const scenarios: { id: number; name: string; folderId: number | null; hookId: number | null }[] =
    (await scenariosRes.json())?.scenarios ?? [];

  const botByFolder = new Map<number, string>();
  for (const f of folders) {
    if (isProductionFolder(f.name)) {
      botByFolder.set(f.id, f.name.replace(/\s*-?\s*production\s*/i, "").trim());
    }
  }

  const hooked = scenarios.filter(
    (s) => s.hookId != null && s.folderId != null && botByFolder.has(s.folderId)
  );
  const perBot = new Map<string, number>();
  for (const s of hooked) {
    const bot = botByFolder.get(s.folderId!)!;
    perBot.set(bot, (perBot.get(bot) ?? 0) + 1);
  }

  return hooked
    .map((s) => {
      const bot = botByFolder.get(s.folderId!)!;
      return {
        hookId: s.hookId!,
        name: (perBot.get(bot) ?? 0) > 1 ? `${bot} · ${s.name.trim()}` : bot,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "he"));
}

// null means the size could not be read, for any reason.
async function readQueueSize(hookId: number, t: string): Promise<number | null> {
  try {
    const res = await fetch(`${MAKE_BASE}/hooks/${hookId}/incomings/stats`, {
      headers: { Authorization: `Token ${t}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const n = (await res.json())?.incomingStat?.queue;
    return typeof n === "number" ? n : null;
  } catch {
    return null;
  }
}

// Returns null when the queue was cleared, otherwise the reason it was not.
async function clearQueue(q: Queue, t: string): Promise<string | null> {
  let reason: string | null = null;
  try {
    const res = await fetch(`${MAKE_BASE}/hooks/${q.hookId}/incomings?confirmed=true`, {
      method: "DELETE",
      headers: { Authorization: `Token ${t}`, "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      reason = String(res.status);
    } else {
      const body = await res.json().catch(() => null);
      reason = body?.error?.message ?? null;
    }
  } catch {
    reason = "לא התקבלה תשובה מ-Make";
  }
  if (reason === null) return null;
  // Make rejects a clear on an empty queue, and a lost response may hide a
  // clear that worked. An empty queue now means nothing is left to clear.
  return (await readQueueSize(q.hookId, t)) === 0 ? null : reason;
}

export async function getQueueSizes(): Promise<{
  queues: QueueInfo[];
  error: string | null;
  fallback: boolean;
}> {
  let list: Queue[];
  let fallback = false;
  try {
    list = await discoverQueues();
    if (list.length === 0) throw new Error("no production queues found");
  } catch {
    list = FALLBACK_QUEUES;
    fallback = true;
  }

  try {
    const t = hooksToken();
    const queues = await Promise.all(
      list.map(async (q) => ({ ...q, queue: await readQueueSize(q.hookId, t) }))
    );
    return { queues, error: null, fallback };
  } catch (e) {
    return {
      queues: list.map((q) => ({ ...q, queue: null })),
      error: e instanceof Error ? e.message : "שגיאה לא ידועה",
      fallback,
    };
  }
}

// shownHookIds is what the user saw when confirming. It is only compared with
// the server's own list and never decides which queue is deleted.
export async function clearQueues(shownHookIds: number[]): Promise<{
  ok: boolean;
  error?: string;
  cleared?: string[];
  alreadyEmpty?: boolean;
  listChanged?: boolean;
  fallback?: boolean;
}> {
  let t: string;
  try {
    t = hooksToken();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "שגיאה" };
  }

  // Make answers 400 ("Cannot read properties of null") when asked to clear an
  // empty queue, so skip the delete for any queue known to be empty.
  const sizes = await getQueueSizes();
  const { fallback } = sizes;

  const shown = new Set(Array.isArray(shownHookIds) ? shownHookIds : []);
  const current = new Set(sizes.queues.map((q) => q.hookId));
  if (shown.size !== current.size || [...current].some((id) => !shown.has(id))) {
    return { ok: false, listChanged: true, fallback };
  }

  const toClear = sizes.queues.filter((q) => q.queue !== 0);
  if (toClear.length === 0) return { ok: true, alreadyEmpty: true, fallback };

  // One queue failing must not stop the others.
  const reasons = await Promise.all(toClear.map((q) => clearQueue(q, t)));
  const cleared = toClear.filter((_, i) => reasons[i] === null).map((q) => q.name);
  const failed = toClear.flatMap((q, i) =>
    reasons[i] === null ? [] : [`${q.name} (${reasons[i]})`]
  );
  return failed.length
    ? { ok: false, error: failed.join(" · "), cleared, fallback }
    : { ok: true, cleared, fallback };
}
