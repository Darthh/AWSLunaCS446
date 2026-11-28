const defaultOrigin = "https://d2i8setpdv1n1q.cloudfront.net";

async function forward(request, { params }) {
  const { path = [] } = await params;
  const resource = path.join("/");
  const base = process.env.LUNA_CLASS_API_ORIGIN || defaultOrigin;
  const valid = {
    GET: /^(?:|search|watchlist|research\/[A-Z]{1,10})$/,
    PUT: /^watchlist\/[A-Z]{1,10}$/,
    DELETE: /^watchlist\/[A-Z]{1,10}$/,
    POST: /^ask$/,
  };
  if (!valid[request.method]?.test(resource)) {
    return Response.json({ error: "Unknown company filings operation." }, { status: 404 });
  }
  if (!resource && process.env.LUNA_CLASS_COGNITO_HOST && process.env.LUNA_CLASS_COGNITO_CLIENT_ID) {
    return Response.json({
      cognitoHost: process.env.LUNA_CLASS_COGNITO_HOST,
      clientId: process.env.LUNA_CLASS_COGNITO_CLIENT_ID,
    }, { headers: { "cache-control": "no-store" } });
  }

  const target = new URL(resource ? `/api/class-research/${resource}` : "/config.json", base);
  target.search = new URL(request.url).search;
  const headers = new Headers({ accept: "application/json" });
  const authorization = request.headers.get("authorization");
  if (resource && authorization) headers.set("authorization", authorization);
  const body = request.method === "POST" ? await request.text() : undefined;
  if (body) {
    if (body.length > 4096) return Response.json({ error: "Questions must fit in 4 KB." }, { status: 413 });
    headers.set("content-type", "application/json");
  }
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

export { forward as GET, forward as POST, forward as PUT, forward as DELETE };
