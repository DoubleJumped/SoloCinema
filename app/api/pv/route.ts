import { allowedOrigin, parsePageView } from "../../../lib/pageviews.ts";

const SUPABASE_TIMEOUT_MS = 5000;

function corsHeaders(origin: string | null): HeadersInit {
  const allowed = allowedOrigin(origin);
  return allowed
    ? { "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Methods": "POST", Vary: "Origin" }
    : { Vary: "Origin" };
}

export function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request.headers.get("origin")) });
}

// Always answers 204: a beacon can't do anything with an error, and a failed
// count must never affect the page.
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const headers = corsHeaders(origin);
  const view = parsePageView(origin, request.headers.get("user-agent"), await request.text());
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;
  if (!view || !supabaseUrl || !supabaseKey) return new Response(null, { status: 204, headers });

  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/record_page_view`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        p_site: view.site,
        p_path: view.path,
        p_referrer_host: view.referrerHost,
        p_new_visitor: view.newVisitor
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS)
    });
    if (!response.ok) console.error(`record_page_view: HTTP ${response.status}`);
  } catch (error) {
    console.error("record_page_view:", error);
  }
  return new Response(null, { status: 204, headers });
}
