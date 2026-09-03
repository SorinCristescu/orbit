import { describe, expect, it } from "vitest";
import { allowedOrigins, corsHeaders, withCors } from "../http.js";

describe("CORS for browser-called HTTP actions", () => {
  const allowed = allowedOrigins("https://orbit.example.com, https://app.example.com");

  it("allows dev origins by default plus the configured ones", () => {
    expect(corsHeaders("http://localhost:3000", allowed)["Access-Control-Allow-Origin"]).toBe("http://localhost:3000");
    expect(corsHeaders("https://orbit.example.com", allowed)["Access-Control-Allow-Origin"]).toBe("https://orbit.example.com");
  });

  it("returns nothing for an unknown or missing origin — never a wildcard with credentials", () => {
    expect(corsHeaders("https://evil.example", allowed)).toEqual({});
    expect(corsHeaders(null, allowed)).toEqual({});
  });

  it("merges headers onto an existing response without losing its own", () => {
    const res = withCors(new Response("x", { status: 201, headers: { "Content-Type": "text/plain" } }), corsHeaders("http://localhost:3000", allowed));
    expect(res.status).toBe(201);
    expect(res.headers.get("Content-Type")).toBe("text/plain");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:3000");
  });
});
