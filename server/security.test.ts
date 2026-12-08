import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import {
  blockSensitivePathsMiddleware,
  createRateLimiter,
  escapeSqlLike,
  hashPasscode,
  isSafeRedirectUrl,
  isSensitivePathRequest,
  isTrustedSameOriginRequest,
  securityHeadersMiddleware,
  timingSafeEqualString,
  verifyPasscodeHash,
} from "./_core/security";
import { sanitizePlainText } from "../shared/campus";

function mockResponse() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = undefined;
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    type() {
      return this;
    },
    send(payload: unknown) {
      body = payload;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;
  return {
    res,
    headers,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe("security utilities", () => {
  it("hashes and verifies passcodes with scrypt in constant time", () => {
    const hash = hashPasscode("campus-secret-99");
    expect(hash).toContain(":");
    expect(hash).not.toContain("campus-secret-99");
    expect(verifyPasscodeHash("campus-secret-99", hash)).toBe(true);
    expect(verifyPasscodeHash("wrong-passcode", hash)).toBe(false);
    expect(verifyPasscodeHash("campus-secret-99", "malformed")).toBe(false);
  });

  it("compares server passcodes in constant time regardless of length", () => {
    expect(timingSafeEqualString("alpha-1234", "alpha-1234")).toBe(true);
    expect(timingSafeEqualString("alpha-1234", "alpha-123")).toBe(false);
    expect(timingSafeEqualString("alpha-1234", "beta-1234")).toBe(false);
  });

  it("escapes SQL LIKE metacharacters so wildcards match literally", () => {
    expect(escapeSqlLike("100%_lab\\room")).toBe("100\\%\\_lab\\\\room");
  });

  it("validates redirect targets to allow only http and https protocols", () => {
    expect(isSafeRedirectUrl("https://cdn.example.com/file.png")).toBe(true);
    expect(isSafeRedirectUrl("http://localhost:3000/asset")).toBe(true);
    expect(isSafeRedirectUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeRedirectUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeRedirectUrl("not a url")).toBe(false);
  });

  it("strips control characters in plain-text sanitization", () => {
    expect(sanitizePlainText("  Library\u0000 Floor 2\u0007  ")).toBe(
      "Library Floor 2"
    );
  });

  it("enforces same-origin CSRF checks on state-changing requests", () => {
    expect(
      isTrustedSameOriginRequest({
        method: "GET",
        headers: {},
      } as Request)
    ).toBe(true);

    expect(
      isTrustedSameOriginRequest({
        method: "POST",
        headers: {
          host: "campusfix.example",
          origin: "https://campusfix.example",
        },
      } as Request)
    ).toBe(true);

    expect(
      isTrustedSameOriginRequest({
        method: "POST",
        headers: {
          host: "campusfix.example",
          origin: "https://attacker.example",
        },
      } as Request)
    ).toBe(false);

    expect(
      isTrustedSameOriginRequest({
        method: "POST",
        headers: {
          host: "campusfix.example",
        },
      } as Request)
    ).toBe(false);

    expect(
      isTrustedSameOriginRequest({
        method: "POST",
        headers: {
          host: "campusfix.example",
          "x-requested-with": "XMLHttpRequest",
        },
      } as Request)
    ).toBe(true);
  });

  it("applies defensive HTTP security headers", () => {
    const mock = mockResponse();
    const next = vi.fn() as NextFunction;
    securityHeadersMiddleware(
      { secure: true, headers: {} } as Request,
      mock.res,
      next
    );
    expect(next).toHaveBeenCalledOnce();
    expect(mock.headers["x-content-type-options"]).toBe("nosniff");
    expect(mock.headers["referrer-policy"]).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(mock.headers["strict-transport-security"]).toContain("max-age=");
  });

  it("rate limits excessive requests per IP bucket", () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      max: 2,
      keyPrefix: "test",
    });
    const req = { ip: "203.0.113.10", headers: {} } as Request;

    const r1 = mockResponse();
    const n1 = vi.fn() as NextFunction;
    limiter(req, r1.res, n1);
    expect(n1).toHaveBeenCalledOnce();

    const r2 = mockResponse();
    const n2 = vi.fn() as NextFunction;
    limiter(req, r2.res, n2);
    expect(n2).toHaveBeenCalledOnce();

    const r3 = mockResponse();
    const n3 = vi.fn() as NextFunction;
    limiter(req, r3.res, n3);
    expect(n3).not.toHaveBeenCalled();
    expect(r3.getStatus()).toBe(429);
    expect(r3.headers["retry-after"]).toBeDefined();
  });

  it("blocks .env files, local stores, server source, and /@fs escapes while allowing app routes", () => {
    const root = process.cwd();
    const blocked = [
      "/.env",
      "/.env.local",
      "/.env.example",
      "/%2eenv",
      "/%252eenv",
      "/.data/campusfix-store.json",
      "/.git/config",
      "/.manus-logs/browserConsole.log",
      "/server/_core/env.ts",
      "/drizzle/schema.ts",
      "/package.json",
      "/tls/cert.pem",
      "/keys/private.key",
      `/@fs${root}/.env`,
      `/@fs${root}/server/_core/env.ts`,
      "/@fs/etc/passwd",
    ];
    for (const url of blocked) {
      expect(isSensitivePathRequest(url, root)).toBe(true);
    }

    const allowed = [
      "/",
      "/track",
      "/staff",
      "/api/health",
      "/api/trpc/campus.colleges",
      "/src/App.tsx",
      "/node_modules/.vite/deps/react.js",
      `/@fs${root}/shared/campus.ts`,
      `/@fs${root}/client/src/App.tsx`,
    ];
    for (const url of allowed) {
      expect(isSensitivePathRequest(url, root)).toBe(false);
    }

    const blockedRes = mockResponse();
    const blockedNext = vi.fn() as NextFunction;
    blockSensitivePathsMiddleware(
      { originalUrl: "/.env", path: "/.env" } as Request,
      blockedRes.res,
      blockedNext
    );
    expect(blockedNext).not.toHaveBeenCalled();
    expect(blockedRes.getStatus()).toBe(404);

    const allowedRes = mockResponse();
    const allowedNext = vi.fn() as NextFunction;
    blockSensitivePathsMiddleware(
      { originalUrl: "/api/health", path: "/api/health" } as Request,
      allowedRes.res,
      allowedNext
    );
    expect(allowedNext).toHaveBeenCalledOnce();
  });
});
