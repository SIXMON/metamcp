import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomUUID,
  sign as signBytes,
} from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

/** The person who signs in at the provider */
export type FakeIdentity = {
  sub: string;
  email: string;
  email_verified?: boolean | string;
  name?: string;
  groups?: string[];
};

type PendingCode = {
  redirectUri: string;
  nonce: string | null;
  codeChallenge: string | null;
  identity: FakeIdentity;
};

const base64url = (value: string | Buffer) =>
  Buffer.from(value).toString("base64url");

const newKey = () => generateKeyPairSync("rsa", { modulusLength: 2048 });

/**
 * A small OpenID Connect provider for tests: discovery, JWKS, userinfo and a
 * token endpoint that checks the client, the redirect URI and PKCE like a
 * real one does.
 */
export class FakeOidcProvider {
  readonly clientId = "metamcp-test";
  readonly clientSecret = randomUUID();
  origin = "";

  /** Answers every request with a 503 */
  offline = false;
  /** What signs ID tokens; only the published key is in the JWKS */
  signedWith: "published key" | "unknown key" | "client secret" =
    "published key";
  /** Issuer written in ID tokens, when not the one of the discovery */
  tokenIssuer: string | null = null;
  /** Puts another nonce than the requested one in ID tokens */
  wrongNonce = false;
  /** ID tokens hold only the subject: the profile comes from userinfo */
  thinIdToken = false;
  /** Claims added to the userinfo answer */
  extraUserInfo: Record<string, unknown> = {};

  private readonly key = newKey();
  private readonly otherKey = newKey();
  private readonly codes = new Map<string, PendingCode>();
  private readonly accessTokens = new Map<string, FakeIdentity>();
  private server?: http.Server;

  get discoveryUrl() {
    return `${this.origin}/.well-known/openid-configuration`;
  }

  async start() {
    this.server = http.createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) =>
      this.server?.listen(0, "127.0.0.1", resolve),
    );
    const { port } = this.server.address() as AddressInfo;
    this.origin = `http://127.0.0.1:${port}`;
  }

  async stop() {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  reset() {
    this.offline = false;
    this.signedWith = "published key";
    this.tokenIssuer = null;
    this.wrongNonce = false;
    this.thinIdToken = false;
    this.extraUserInfo = {};
  }

  /**
   * What the provider does with the authorization URL once the person signed
   * in: the address their browser is sent back to.
   */
  approve(authorizationUrl: string, identity: FakeIdentity): URL {
    const params = new URL(authorizationUrl).searchParams;
    const redirectUri = params.get("redirect_uri") ?? "";
    const code = randomUUID();
    this.codes.set(code, {
      redirectUri,
      nonce: params.get("nonce"),
      codeChallenge: params.get("code_challenge"),
      identity,
    });
    const back = new URL(redirectUri);
    back.searchParams.set("code", code);
    back.searchParams.set("state", params.get("state") ?? "");
    return back;
  }

  idToken(identity: FakeIdentity, nonce: string | null = null): string {
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      ...(this.thinIdToken ? { sub: identity.sub } : identity),
      iss: this.tokenIssuer ?? this.origin,
      aud: this.clientId,
      iat: now,
      exp: now + 300,
      ...(nonce && { nonce: this.wrongNonce ? "another-nonce" : nonce }),
    };
    const alg = this.signedWith === "client secret" ? "HS256" : "RS256";
    const content = [{ alg, kid: "test", typ: "JWT" }, claims]
      .map((part) => base64url(JSON.stringify(part)))
      .join(".");
    return `${content}.${base64url(this.signature(content))}`;
  }

  private signature(content: string): Buffer {
    if (this.signedWith === "client secret") {
      return createHmac("sha256", this.clientSecret).update(content).digest();
    }
    const key = this.signedWith === "published key" ? this.key : this.otherKey;
    return signBytes("RSA-SHA256", Buffer.from(content), key.privateKey);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const answer = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (this.offline) return answer(503, { error: "unavailable" });

    switch (new URL(req.url ?? "/", this.origin).pathname) {
      case "/.well-known/openid-configuration":
        return answer(200, {
          issuer: this.origin,
          authorization_endpoint: `${this.origin}/authorize`,
          token_endpoint: `${this.origin}/token`,
          userinfo_endpoint: `${this.origin}/userinfo`,
          jwks_uri: `${this.origin}/jwks`,
          id_token_signing_alg_values_supported: ["RS256"],
        });
      case "/jwks":
        return answer(200, {
          keys: [
            {
              ...this.key.publicKey.export({ format: "jwk" }),
              kid: "test",
              alg: "RS256",
              use: "sig",
            },
          ],
        });
      case "/token": {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        return this.exchange(req, new URLSearchParams(raw), answer);
      }
      case "/userinfo": {
        const token = req.headers.authorization?.replace("Bearer ", "") ?? "";
        const identity = this.accessTokens.get(token);
        return identity
          ? answer(200, { ...identity, ...this.extraUserInfo })
          : answer(401, { error: "invalid_token" });
      }
      default:
        return answer(404, { error: "not_found" });
    }
  }

  private exchange(
    req: http.IncomingMessage,
    form: URLSearchParams,
    answer: (status: number, body: unknown) => void,
  ) {
    const basic = Buffer.from(
      req.headers.authorization?.replace("Basic ", "") ?? "",
      "base64",
    ).toString();
    const [clientId, clientSecret] = basic
      ? basic.split(":")
      : [form.get("client_id"), form.get("client_secret")];
    if (clientId !== this.clientId || clientSecret !== this.clientSecret) {
      return answer(401, { error: "invalid_client" });
    }

    const code = form.get("code") ?? "";
    const pending = this.codes.get(code);
    this.codes.delete(code);
    const challenge = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      !pending ||
      pending.redirectUri !== form.get("redirect_uri") ||
      (pending.codeChallenge && pending.codeChallenge !== challenge)
    ) {
      return answer(400, { error: "invalid_grant" });
    }

    const accessToken = randomUUID();
    this.accessTokens.set(accessToken, pending.identity);
    return answer(200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 300,
      id_token: this.idToken(pending.identity, pending.nonce),
    });
  }
}
