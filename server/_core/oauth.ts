import { COOKIE_NAME, ONE_YEAR_MS, OAUTH_STATE_COOKIE, decodeOAuthState } from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import {
  claimLocalStaffPasscodeHash,
  getLocalStaffPasscodeHash,
} from "../db/memoryStore";
import { getSessionCookieOptions } from "./cookies";
import { ENV } from "./env";
import { sdk } from "./sdk";
import {
  hashPasscode,
  timingSafeEqualString,
  verifyPasscodeHash,
} from "./security";

function getQueryParam(req: Request, key: string): string | undefined {
  const value = req.query[key];
  return typeof value === "string" ? value : undefined;
}

function isManusOAuthConfigured(): boolean {
  return Boolean(ENV.oAuthServerUrl && ENV.appId);
}

export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/callback", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");

    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }

    // CSRF guard: the nonce in `state` must match the one-time cookie that
    // startLogin set in the browser that began this login.
    const { nonce } = decodeOAuthState(state);
    const expectedNonce = parseCookieHeader(req.headers.cookie ?? "")[OAUTH_STATE_COOKIE];
    if (!nonce || nonce !== expectedNonce) {
      res.status(403).json({ error: "invalid oauth state" });
      return;
    }
    res.clearCookie(OAUTH_STATE_COOKIE, { path: "/", secure: true, sameSite: "none" });

    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, state);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);

      if (!userInfo.openId) {
        res.status(400).json({ error: "openId missing from user info" });
        return;
      }

      await db.upsertUser({
        openId: userInfo.openId,
        name: userInfo.name || null,
        email: userInfo.email ?? null,
        loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
        lastSignedIn: new Date(),
      });

      const sessionToken = await sdk.createSessionToken(userInfo.openId, {
        name: userInfo.name || "",
        expiresInMs: ONE_YEAR_MS,
      });

      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });

      res.redirect(302, "/");
    } catch (error) {
      console.error("[OAuth] Callback failed", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });

  app.get("/api/oauth/local-status", (_req: Request, res: Response) => {
    const oauthConfigured = isManusOAuthConfigured();
    const envPasscodeSet = Boolean(ENV.staffAccessPasscode.trim());
    const claimedHash = getLocalStaffPasscodeHash();
    res.set("Cache-Control", "no-store").json({
      oauthConfigured,
      needsSetup: !oauthConfigured && !envPasscodeSet && !claimedHash,
    });
  });

  app.post("/api/oauth/demo-login", async (req: Request, res: Response) => {
    if (isManusOAuthConfigured()) {
      res.status(404).json({ error: "Local staff login is disabled when OAuth is configured" });
      return;
    }

    const rawPasscode =
      typeof (req.body as { passcode?: unknown } | undefined)?.passcode === "string"
        ? ((req.body as { passcode: string }).passcode).trim()
        : "";

    if (rawPasscode.length < 6 || rawPasscode.length > 128) {
      res.status(400).json({ error: "Enter a staff passcode (6–128 characters)." });
      return;
    }

    const envPasscode = ENV.staffAccessPasscode.trim();
    if (envPasscode) {
      if (!timingSafeEqualString(rawPasscode, envPasscode)) {
        res.status(401).json({ error: "Invalid staff passcode." });
        return;
      }
    } else {
      const existingHash = getLocalStaffPasscodeHash();
      if (existingHash) {
        if (!verifyPasscodeHash(rawPasscode, existingHash)) {
          res.status(401).json({ error: "Invalid staff passcode." });
          return;
        }
      } else {
        // First-run setup: atomically claim and scrypt-hash the initial passcode.
        const hashed = hashPasscode(rawPasscode);
        if (!claimLocalStaffPasscodeHash(hashed)) {
          const raceHash = getLocalStaffPasscodeHash();
          if (!raceHash || !verifyPasscodeHash(rawPasscode, raceHash)) {
            res.status(401).json({ error: "Invalid staff passcode." });
            return;
          }
        }
      }
    }

    try {
      const openId = "local-staff-admin";
      await db.upsertUser({
        openId,
        name: "Campus Staff",
        email: "staff@campusfix.local",
        loginMethod: "local",
        role: "admin",
        lastSignedIn: new Date(),
      });
      const sessionToken = await sdk.createSessionToken(openId, {
        name: "Campus Staff",
        expiresInMs: ONE_YEAR_MS,
      });
      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });
      res.set("Cache-Control", "no-store").json({ success: true, token: sessionToken });
    } catch (error) {
      console.error("[OAuth] Local login failed", error instanceof Error ? error.message : "Unknown error");
      res.status(500).json({ error: "Local login failed" });
    }
  });
}
