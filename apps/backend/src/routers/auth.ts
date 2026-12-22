import express from "express";

import { auth } from "../auth";
import { runWithAuthRequestContext } from "../lib/access/auth-request-context";
import { toCurrentCallbackPath } from "../lib/access/sso-compat";
import { clientAddress } from "../lib/request-context";
import logger from "../utils/logger";

/**
 * Mounts better-auth under `/api/auth`, by handing it web `Request` objects.
 * The JSON body must have been parsed before.
 */
const authRouter = express.Router();

authRouter.use(async (req, res, next) => {
  if (!req.path.startsWith("/api/auth")) {
    next();
    return;
  }
  try {
    // Create a web Request object from Express request
    const url = new URL(req.url, `http://${req.headers.host}`);
    url.pathname = toCurrentCallbackPath(url.pathname);
    const headers = new Headers();

    // Copy headers from Express request
    Object.entries(req.headers).forEach(([key, value]) => {
      if (value) {
        headers.set(key, Array.isArray(value) ? value[0] : value);
      }
    });
    // better-auth keys its sign-in rate limits on X-Forwarded-For. The
    // incoming header may be client-supplied (Next.js passes it through
    // untouched), so hand over the address resolved from trusted proxies.
    const address = clientAddress(req);
    if (address) {
      headers.set("x-forwarded-for", address);
    } else {
      headers.delete("x-forwarded-for");
    }

    // Create Request object
    const request = new Request(url.toString(), {
      method: req.method,
      headers,
      body:
        req.method !== "GET" && req.method !== "HEAD"
          ? JSON.stringify(req.body)
          : undefined,
    });

    // Call better-auth directly. The request context lets OIDC profile
    // mapping hand the groups claim over to the RBAC database hooks.
    const response = await runWithAuthRequestContext({}, () =>
      auth.handler(request),
    );

    // Convert Response back to Express response
    res.status(response.status);

    // Copy headers. Set-Cookie can repeat (session token, cached session
    // data...): setting it once per value would keep only the last cookie.
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() !== "set-cookie") {
        res.setHeader(key, value);
      }
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) {
      res.setHeader("set-cookie", cookies);
    }

    // Send body
    const body = await response.text();
    res.send(body);
  } catch (error) {
    logger.error("Auth route error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default authRouter;
