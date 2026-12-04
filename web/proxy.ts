import { NextResponse, type NextRequest } from "next/server";

// Next.js 16.5 does not server-render the not-found boundary when notFound()
// is thrown from a page (vercel/next.js#99793). Validate the upload id here
// instead and rewrite to a real route that renders the same UI with a 404.
// If the existence check cannot run, fall through and let the page render its
// own fallback (or the database error boundary).

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND_PATH = "/uploads/not-found";

async function uploadExists(id: string): Promise<boolean | null> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!base || !key) return null;
  try {
    const res = await fetch(
      `${base.replace(/\/$/, "")}/rest/v1/uploads?select=id&id=eq.${encodeURIComponent(id)}&limit=1`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        cache: "no-store",
        signal: AbortSignal.timeout(2500),
      },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as unknown;
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path === NOT_FOUND_PATH) return NextResponse.next();

  const match = path.match(/^\/uploads\/([^/]+)\/?$/);
  if (!match) return NextResponse.next();

  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    id = match[1];
  }

  const exists = UUID.test(id) ? await uploadExists(id) : false;
  if (exists === false) {
    return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url), {
      status: 404,
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/uploads/:path*"],
};
