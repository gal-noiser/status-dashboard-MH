"use server";

const MAKE_BASE = "https://eu2.make.com/api/v2";

const QUEUES = [
  { hookId: 3702983, name: "וואטסאפ" },
  { hookId: 4217887, name: "טלגרם" },
];

export type QueueInfo = { hookId: number; name: string; queue: number | null };

function token(): string {
  const t = process.env.MAKE_HOOKS_TOKEN;
  if (!t) throw new Error("MAKE_HOOKS_TOKEN not configured");
  return t;
}

export async function getQueueSizes(): Promise<{
  queues: QueueInfo[];
  error: string | null;
}> {
  try {
    const t = token();
    const queues = await Promise.all(
      QUEUES.map(async (q) => {
        const res = await fetch(`${MAKE_BASE}/hooks/${q.hookId}/incomings/stats`, {
          headers: { Authorization: `Token ${t}` },
          cache: "no-store",
        });
        if (!res.ok) return { ...q, queue: null };
        const data = await res.json();
        const n = data?.incomingStat?.queue;
        return { ...q, queue: typeof n === "number" ? n : null };
      })
    );
    return { queues, error: null };
  } catch (e) {
    return {
      queues: QUEUES.map((q) => ({ ...q, queue: null })),
      error: e instanceof Error ? e.message : "שגיאה לא ידועה",
    };
  }
}

export async function clearQueues(): Promise<{
  ok: boolean;
  error?: string;
  alreadyEmpty?: boolean;
}> {
  let t: string;
  try {
    t = token();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "שגיאה" };
  }

  // Make answers 400 ("Cannot read properties of null") when asked to clear an
  // empty queue, so skip the delete for any queue known to be empty.
  const sizes = await getQueueSizes();
  const toClear = QUEUES.filter(
    (q) => sizes.queues.find((x) => x.hookId === q.hookId)?.queue !== 0
  );
  if (toClear.length === 0) return { ok: true, alreadyEmpty: true };

  const failed: string[] = [];
  for (const q of toClear) {
    const res = await fetch(`${MAKE_BASE}/hooks/${q.hookId}/incomings?confirmed=true`, {
      method: "DELETE",
      headers: { Authorization: `Token ${t}`, "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    if (!res.ok) {
      failed.push(`${q.name}: ${res.status}`);
      continue;
    }
    const body = await res.json().catch(() => null);
    if (body?.error?.message) failed.push(`${q.name}: ${body.error.message}`);
  }
  return failed.length ? { ok: false, error: failed.join(" · ") } : { ok: true };
}
