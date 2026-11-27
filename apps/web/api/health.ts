export default {
  fetch(request: Request): Response {
    if (request.method !== "GET") {
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET" },
      });
    }
    return Response.json({ ok: true });
  },
};
