"use client";

import { useState, useTransition } from "react";
import { clearQueues, type QueueInfo } from "@/lib/clearQueue";

// Queues whose size could not be read are still cleared, so the confirm text
// has to say so instead of counting them as 0.
function clearLabel(total: number, unknown: number): string {
  const unknownText =
    unknown === 1 ? "תור אחד שלא הצלחתי לבדוק" : `${unknown} תורים שלא הצלחתי לבדוק`;
  if (unknown === 0) return `לנקות ${total} הודעות`;
  if (total === 0) return `לנקות ${unknownText}`;
  return `לנקות ${total} הודעות, ועוד ${unknownText}`;
}

export function ClearQueueButton({
  queues,
  error,
  fallback,
}: {
  queues: QueueInfo[];
  error: string | null;
  fallback: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const [armed, setArmed] = useState(false);
  const [result, setResult] = useState<"idle" | "ok" | "empty" | "changed" | "error">("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [cleared, setCleared] = useState<string[]>([]);
  const [usedFallback, setUsedFallback] = useState(false);

  const total = queues.reduce((sum, q) => sum + (q.queue ?? 0), 0);
  const unknown = queues.filter((q) => q.queue === null).length;

  function onClick() {
    if (!armed) {
      setArmed(true);
      setResult("idle");
      return;
    }
    startTransition(async () => {
      const r = await clearQueues(queues.map((q) => q.hookId)).catch(() => null);
      setArmed(false);
      if (!r) {
        setResult("error");
        setErrorText("לא התקבלה תשובה מהשרת, וייתכן שחלק מהתורים נוקו. רענני את הדף ובדקי.");
        setCleared([]);
        setUsedFallback(false);
        return;
      }
      setResult(r.ok ? (r.alreadyEmpty ? "empty" : "ok") : r.listChanged ? "changed" : "error");
      setUsedFallback(r.fallback ?? false);
      setErrorText(r.error ?? null);
      setCleared(r.cleared ?? []);
    });
  }

  return (
    <section className="rounded-lg border-2 border-[#d03b3b] bg-[#d03b3b]/5 p-6 text-center space-y-4">
      <h2 className="text-lg font-bold text-[#d03b3b]">ניקוי תור הודעות אחרי קריסה</h2>
      <p className="text-sm text-[#52514e]">
        מוחק את כל ההודעות שמחכות בתור של הבוט, כדי שהודעות ישנות לא ישוחררו לערוץ כשהבוט חוזר.
        הפעולה אינה הפיכה.
      </p>
      <p className="text-sm text-[#52514e]">
        הכפתור עוזר רק כשההודעות נתקעו בתור של Make. הודעות שכבר הגיעו לביקון ומחכות שם לשליחה
        לא יימחקו מכאן.
      </p>
      <p className="text-sm font-bold text-[#d03b3b]">
        אחרי תקלה: קודם ללחוץ כאן, ורק אחר כך להכניס אמצעי תשלום או להפעיל את התרחישים מחדש.
      </p>
      {error ? (
        <p className="text-sm text-[#d03b3b]">לא הצלחתי לבדוק את גודל התור: {error}</p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {queues.map((q) => {
            const waiting = (q.queue ?? 0) > 0;
            return (
              <div
                key={q.hookId}
                className={`rounded-lg border bg-white px-3 py-3 ${
                  waiting ? "border-2 border-[#d03b3b]" : "border-black/10"
                }`}
              >
                <div className="text-xs text-[#52514e] leading-snug min-h-[2rem]">{q.name}</div>
                <div
                  className={`text-3xl font-bold mt-1 ${
                    waiting ? "text-[#d03b3b]" : q.queue === null ? "text-[#898781]" : "text-[#0b0b0b]"
                  }`}
                >
                  {q.queue ?? "?"}
                </div>
                <div className="text-xs text-[#898781]">
                  {q.queue === null ? "לא הצלחתי לבדוק, יימחק בלחיצה" : "ממתינות בתור"}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {fallback && (
        <p className="text-xs text-[#52514e]">
          לא הצלחתי לקרוא את תיקיות ה-production מ-Make, מוצגת רשימת התורים הקבועה.
        </p>
      )}
      <button
        type="button"
        disabled={isPending}
        onClick={onClick}
        className="w-full rounded-xl bg-[#d03b3b] px-6 py-5 text-2xl font-bold text-white shadow hover:bg-[#b32f2f] disabled:opacity-60"
      >
        {isPending
          ? "מנקה..."
          : armed
            ? `לחצי שוב לאישור — ${clearLabel(total, unknown)}`
            : "נקי את התור"}
      </button>
      {armed && !isPending && (
        <button
          type="button"
          onClick={() => setArmed(false)}
          className="text-sm text-[#52514e] underline"
        >
          ביטול
        </button>
      )}
      {result === "ok" && <p className="text-sm font-medium text-[#0ca30c]">✓ נוקו: {cleared.join(" · ")}. רענני כדי לראות את הגודל החדש.</p>}
      {result === "empty" && <p className="text-sm font-medium text-[#52514e]">התור כבר ריק, אין מה לנקות.</p>}
      {result === "changed" && (
        <p className="text-sm font-medium text-[#d03b3b]">
          רשימת התורים השתנתה מאז שהדף נטען, ולכן לא נמחק כלום. רענני את הדף, בדקי את הרשימה ולחצי שוב.
        </p>
      )}
      {result === "error" && (
        <div className="text-sm space-y-1">
          <p className="font-medium text-[#d03b3b]">
            {cleared.length > 0 ? "חלק מהתורים לא נוקו" : "הניקוי נכשל"}: {errorText}
          </p>
          {cleared.length > 0 && <p className="text-[#0ca30c]">✓ נוקו: {cleared.join(" · ")}</p>}
        </div>
      )}
      {(result === "ok" || result === "empty" || result === "error") && usedFallback && (
        <p className="text-xs text-[#52514e]">
          לא הצלחתי לקרוא את תיקיות ה-production מ-Make, ולכן הניקוי פעל לפי רשימת התורים הקבועה.
        </p>
      )}
    </section>
  );
}
