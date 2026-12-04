import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// Daily Vercel cron (see vercel.json) keeps the free-tier project from
// pausing after a week of inactivity.
export async function GET() {
  const started = Date.now();
  try {
    const { error } = await db()
      .from("uploads")
      .select("id", { head: true, count: "exact" })
      .limit(1);
    if (error) throw new Error(error.message);
    return NextResponse.json({
      ok: true,
      ms: Date.now() - started,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        ms: Date.now() - started,
        error: err instanceof Error ? err.message : "unavailable",
      },
      { status: 503 },
    );
  }
}
