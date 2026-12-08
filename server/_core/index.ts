import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import {
  blockSensitivePathsMiddleware,
  createRateLimiter,
  sameOriginGuardMiddleware,
  securityHeadersMiddleware,
} from "./security";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";

async function startServer() {
  const app = express();
  const server = createServer(app);

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(securityHeadersMiddleware);
  app.use(blockSensitivePathsMiddleware);

  // Tight request body limits prevent oversized payload denial-of-service.
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: true }));

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("application/javascript")
      .send(publicPlatformScript());
  });

  const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 30,
    keyPrefix: "auth",
  });
  const trpcWriteRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 60,
    keyPrefix: "trpc-write",
  });
  const trpcReadRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 240,
    keyPrefix: "trpc-read",
  });

  app.use("/api/oauth", authRateLimiter, sameOriginGuardMiddleware);
  registerOAuthRoutes(app);

  // tRPC API with same-origin CSRF protection and method-aware rate limits
  app.use(
    "/api/trpc",
    sameOriginGuardMiddleware,
    (req, res, next) =>
      req.method === "POST"
        ? trpcWriteRateLimiter(req, res, next)
        : trpcReadRateLimiter(req, res, next),
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Final error handler prevents leaking stack traces to clients.
  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      console.error(
        "[Server] Unhandled error:",
        err instanceof Error ? err.message : "Unknown error"
      );
      if (res.headersSent) return;
      res.status(500).json({ error: "Internal server error" });
    }
  );

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
  server.on("error", error => {
    console.error("Server failed:", error.message);
    process.exit(1);
  });
  server.listen(port, "0.0.0.0", () =>
    console.log(`Server listening on port ${port}`)
  );
}

startServer().catch(error => {
  console.error(error);
  process.exit(1);
});
