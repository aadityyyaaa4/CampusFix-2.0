import crypto from "node:crypto";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";

/**
 * Apply defensive HTTP security headers while remaining compatible with
 * cross-origin preview iframes.
 */
export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=()"
  );
  if (req.secure || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }
  next();
}

/**
 * Extract the best-effort client IP from Express (respecting trust proxy).
 */
export function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0]?.trim() || req.ip || "unknown";
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

type RateBucket = {
  count: number;
  resetAt: number;
};

export type RateLimitOptions = {
  windowMs: number;
  max: number;
  keyPrefix: string;
};

/**
 * Lightweight in-memory sliding-window rate limiter with automatic pruning.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, RateBucket>();

  const prune = (now: number) => {
    if (buckets.size < 2000) return;
    buckets.forEach((bucket, key) => {
      if (bucket.resetAt <= now) buckets.delete(key);
    });
  };

  return function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    const now = Date.now();
    prune(now);

    const key = `${options.keyPrefix}:${getClientIp(req)}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.max - bucket.count);
    res.setHeader("X-RateLimit-Limit", String(options.max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));

    if (bucket.count > options.max) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((bucket.resetAt - now) / 1000)
      );
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({
        error: "Too many requests. Please wait a moment and try again.",
      });
      return;
    }

    next();
  };
}

/**
 * Verify that state-changing requests using cookies originate from the same host
 * (or declare a custom X-Requested-With header when origin is omitted by non-browser callers).
 */
export function isTrustedSameOriginRequest(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }

  const forwardedHost = req.headers["x-forwarded-host"];
  const expectedHost = (
    typeof forwardedHost === "string"
      ? forwardedHost.split(",")[0]?.trim()
      : req.headers.host
  )?.toLowerCase();

  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.length > 0) {
    try {
      const parsed = new URL(origin);
      return Boolean(expectedHost && parsed.host.toLowerCase() === expectedHost);
    } catch {
      return false;
    }
  }

  const referer = req.headers.referer;
  if (typeof referer === "string" && referer.length > 0) {
    try {
      const parsed = new URL(referer);
      return Boolean(expectedHost && parsed.host.toLowerCase() === expectedHost);
    } catch {
      return false;
    }
  }

  // Non-browser clients without Origin/Referer must supply a custom header
  // or Authorization Bearer token (immune to classic form CSRF).
  return (
    req.headers["x-requested-with"] === "XMLHttpRequest" ||
    (typeof req.headers.authorization === "string" &&
      req.headers.authorization.startsWith("Bearer "))
  );
}

export function sameOriginGuardMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!isTrustedSameOriginRequest(req)) {
    res.status(403).json({ error: "Cross-origin request rejected" });
    return;
  }
  next();
}

/**
 * Hash a user-chosen staff passcode using Node's built-in scrypt with a 16-byte random salt.
 */
export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(passcode, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

/**
 * Constant-time verification against a stored `salt:hash` string.
 */
export function verifyPasscodeHash(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = crypto.scryptSync(passcode, salt, 64);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Constant-time string comparison for server-configured passcodes.
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Escape SQL LIKE metacharacters (%, _, \) so user search strings match literally.
 */
export function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, char => `\\${char}`);
}

/**
 * Validate redirect targets from external services to permit only HTTP(S) URLs.
 */
export function isSafeRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

const SENSITIVE_DOT_SEGMENTS = [
  ".env",
  ".git",
  ".data",
  ".manus",
  ".aistudio",
  ".vscode",
  ".idea",
  ".npm",
  ".pnpm",
  ".prettier",
  ".dockerignore",
  ".gitignore",
  ".ds_store",
];

const SENSITIVE_TOP_SEGMENTS = new Set([
  "server",
  "drizzle",
  "data",
  "patches",
  "package.json",
  "package-lock.json",
  "bun.lock",
  "pnpm-workspace.yaml",
  "tsconfig.json",
  "drizzle.config.ts",
  "vite.config.ts",
  "vitest.config.ts",
  "app.config.ts",
  "components.json",
  "dockerfile",
  "seed-pune-directory.ts",
  "template.json",
  "plan.md",
  "todo.md",
  "readme.md",
  "pune-engineering-research.md",
]);

const SENSITIVE_EXTENSIONS = [
  ".env",
  ".pem",
  ".key",
  ".crt",
  ".p12",
  ".pfx",
  ".jks",
  ".sqlite",
  ".sqlite3",
  ".db",
  ".log",
  ".bak",
];

/**
 * Detect requests targeting .env files, hidden storage/config files, server source,
 * certificates, or Vite /@fs paths outside client/shared/node_modules.
 */
export function isSensitivePathRequest(
  rawUrl: string,
  projectRoot: string = process.cwd()
): boolean {
  const pathOnly = (rawUrl.split(/[?#]/)[0] ?? "").trim();
  if (!pathOnly) return false;

  let decoded = pathOnly;
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return true;
    }
  }

  if (decoded.includes("\0")) return true;

  const normalized = path.posix.normalize(decoded.replace(/\\/g, "/"));
  const segments = normalized.split("/").filter(Boolean);

  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (
      SENSITIVE_DOT_SEGMENTS.some(prefix => lower.startsWith(prefix)) ||
      SENSITIVE_EXTENSIONS.some(ext => lower.endsWith(ext))
    ) {
      return true;
    }
  }

  if (normalized.startsWith("/@fs/")) {
    const fsTarget = path.resolve(normalized.slice("/@fs".length));
    const allowedRoots = [
      path.resolve(projectRoot, "client"),
      path.resolve(projectRoot, "shared"),
      path.resolve(projectRoot, "node_modules"),
    ];
    const isAllowedFs = allowedRoots.some(
      root => fsTarget === root || fsTarget.startsWith(`${root}${path.sep}`)
    );
    if (!isAllowedFs) return true;
  }

  const firstSeg = segments[0]?.toLowerCase();
  if (firstSeg && SENSITIVE_TOP_SEGMENTS.has(firstSeg)) {
    return true;
  }

  return false;
}

export function blockSensitivePathsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (isSensitivePathRequest(req.originalUrl || req.path || "/")) {
    res.status(404).type("text/plain").send("Not found");
    return;
  }
  next();
}

