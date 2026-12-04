import { NextResponse } from "next/server";
import { getUpload } from "@/lib/data";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const upload = await getUpload(id);
    if (!upload) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    return NextResponse.json({
      id: upload.id,
      filename: upload.filename,
      created_at: upload.created_at,
      period_start: upload.period_start,
      period_end: upload.period_end,
      report: upload.report,
    });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
