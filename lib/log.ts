export type LogRow = {
  timestamp: string;
  source: string;
  message_id: string;
  group_id: string;
  result: string;
  reason: string | null;
  text: string | null;
};

export type StatusCount = {
  status: string;
  count: number;
};

export type MessageGroup = {
  group_id: string;
  group_name: string;
  result: string;
  reason: string | null;
};

export type MessageSummary = {
  message_id: string;
  text: string | null;
  source: string;
  timestamp: string;
  groups: MessageGroup[];
};

export type GroupNameEntry = { group_id: string; group_number: string; bot?: string };

export type LogFeed = {
  rows: LogRow[];
  groupNames: Map<string, string>;
  expectedCountByBot: Map<string, number>;
};

// Maps a log row's free-text `source` to the "שיוך" value used in טאב לגל.
export function normalizeSourceBot(source: string): string {
  return source.includes("תרגום") ? "בוט תרגום" : "בוט הפצה";
}

export async function fetchLog(): Promise<LogFeed> {
  const url = process.env.LOG_FEED_URL;
  if (!url) throw new Error("LOG_FEED_URL not configured");
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Log feed failed: ${res.status}`);
  }
  const data = await res.json();
  const rows: LogRow[] = Array.isArray(data?.log) ? data.log : [];
  const groupEntries: GroupNameEntry[] = Array.isArray(data?.groups)
    ? data.groups
    : [];
  const groupNames = new Map(
    groupEntries.map((g) => [g.group_id, g.group_number])
  );
  const expectedCountByBot = new Map<string, number>();
  for (const g of groupEntries) {
    if (!g.bot) continue;
    expectedCountByBot.set(g.bot, (expectedCountByBot.get(g.bot) ?? 0) + 1);
  }
  return { rows, groupNames, expectedCountByBot };
}

export function resolveGroupName(
  group_id: string,
  groupNames: Map<string, string>
): string {
  return groupNames.get(group_id) ?? group_id;
}

export function todayRows(rows: LogRow[]): LogRow[] {
  const todayKey = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  return rows.filter((r) => {
    const rowKey = new Date(r.timestamp).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
    return rowKey === todayKey;
  });
}

export function statusBreakdown(rows: LogRow[]): StatusCount[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = row.result ?? "(ללא סטטוס)";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);
}

export type DayStatusBucket = {
  date: string; // YYYY-MM-DD
  counts: Record<string, number>;
};

export function distinctStatuses(rows: LogRow[]): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    seen.add(row.result ?? "(ללא סטטוס)");
  }
  return Array.from(seen);
}

export function dailyStatusTrend(rows: LogRow[], days = 14): DayStatusBucket[] {
  const buckets = new Map<string, DayStatusBucket>();
  const now = new Date();

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    buckets.set(key, { date: key, counts: {} });
  }

  for (const row of rows) {
    const key = row.timestamp?.slice(0, 10);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    const status = row.result ?? "(ללא סטטוס)";
    bucket.counts[status] = (bucket.counts[status] ?? 0) + 1;
  }

  return Array.from(buckets.values());
}

export function recentMessages(
  rows: LogRow[],
  groupNames: Map<string, string>,
  limit = 5,
  expectedCountByBot: Map<string, number> = new Map()
): MessageSummary[] {
  const byMessage = new Map<string, LogRow[]>();
  for (const row of rows) {
    const list = byMessage.get(row.message_id) ?? [];
    list.push(row);
    byMessage.set(row.message_id, list);
  }

  const summaries: MessageSummary[] = Array.from(byMessage.entries())
    .filter(([, group_rows]) => {
      const source = group_rows[0].source;
      const expected = expectedCountByBot.get(normalizeSourceBot(source));
      if (!expected) return true; // unknown bot — don't hide, just show what we have
      const distinctGroups = new Set(group_rows.map((r) => r.group_id)).size;
      return distinctGroups >= expected;
    })
    .map(([message_id, group_rows]) => {
      const latest = group_rows.reduce((a, b) =>
        a.timestamp > b.timestamp ? a : b
      );
      return {
        message_id,
        text: group_rows.find((r) => r.text)?.text ?? null,
        source: latest.source,
        timestamp: latest.timestamp,
        groups: group_rows
          .map((r) => ({
            group_id: r.group_id,
            group_name: resolveGroupName(r.group_id, groupNames),
            result: r.result,
            reason: r.reason,
          }))
          .sort((a, b) => {
            const na = Number(a.group_name);
            const nb = Number(b.group_name);
            const aIsNum = a.group_name !== "" && !Number.isNaN(na);
            const bIsNum = b.group_name !== "" && !Number.isNaN(nb);
            if (aIsNum && bIsNum) return na - nb;
            if (aIsNum) return -1;
            if (bIsNum) return 1;
            return a.group_name.localeCompare(b.group_name);
          }),
      };
    }
  );

  return summaries
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
    .slice(0, limit);
}
