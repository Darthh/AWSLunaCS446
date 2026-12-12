// The deployed class stack. Local runs talk to it too unless LUNA_CLASS_API_ORIGIN points somewhere else
const defaultOrigin = "https://d2i8setpdv1n1q.cloudfront.net";

// Passes browser calls on /api/cs446 through to the class research API on AWS
async function forward(request, { params }) {
  const { path = [] } = await params;
  const resource = path.join("/");
  const base = process.env.LUNA_CLASS_API_ORIGIN || defaultOrigin;
  // Only these method and path pairs get through. Everything else is a 404
  const valid = {
    GET: /^(?:|search|watchlist|watchlists|research\/[A-Z]{1,10})$/,
    PUT: /^(?:watchlists|watchlist\/[A-Z0-9][A-Z0-9.=-]{0,14})$/,
    DELETE: /^watchlist\/[A-Z0-9][A-Z0-9.=-]{0,14}$/,
    POST: /^ask$/,
  };
  if (!valid[request.method]?.test(resource)) {
    return Response.json({ error: "Unknown company filings operation." }, { status: 404 });
  }
  // An empty path asks for the Cognito settings. Use our own env values when we have them
  if (!resource && process.env.LUNA_CLASS_COGNITO_HOST && process.env.LUNA_CLASS_COGNITO_CLIENT_ID) {
    return Response.json({
      cognitoHost: process.env.LUNA_CLASS_COGNITO_HOST,
      clientId: process.env.LUNA_CLASS_COGNITO_CLIENT_ID,
    }, { headers: { "cache-control": "no-store" } });
  }

  // Otherwise forward to the research API, or fetch config.json from the stack for the Cognito settings
  const target = new URL(resource ? `/api/class-research/${resource}` : "/config.json", base);
  target.search = new URL(request.url).search;
  const headers = new Headers({ accept: "application/json" });
  // Only pass the user's token along on real API calls
  const authorization = request.headers.get("authorization");
  if (resource && authorization) headers.set("authorization", authorization);
  // Questions (POST ask) and the saved watchlists (PUT watchlists) carry a JSON body
  const body = request.method === "POST" || request.method === "PUT" ? (await request.text()) || undefined : undefined;
  if (body) {
    // Same caps as the Lambda, checked here so big bodies never leave this server
    if (body.length > (resource === "watchlists" ? 131072 : 4096)) return Response.json({ error: "That request is too large." }, { status: 413 });
    headers.set("content-type", "application/json");
  }
  // Stream the reply straight back to the browser and never cache it
  try {
    const response = await fetch(target, { method: request.method, headers, body, cache: "no-store", signal: AbortSignal.timeout(27_000) });
    return new Response(response.body, {
      status: response.status,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  } catch {
    return Response.json({ error: "The company filings service is temporarily unavailable." }, { status: 503 });
  }
}

// One function handles every method
export { forward as GET, forward as POST, forward as PUT, forward as DELETE };
