import { createHash, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import "./localhost.ts";
import { manifest } from "./manifest.ts";

const MINUTE = 60_000;
export const ACCESS_TOKEN_LASTS = 15 * MINUTE;
export const CLIENT_SECRET = "a-client-secret";

interface User {
  id: string;
  username: string;
  restricted: boolean;
}
interface SignInRequest {
  redirectUri: string;
  nonce: string | null;
  scope: string[];
  challenge: string;
  user: User;
  expiresAt: number;
}

/**
 * Plays the OllinOne Hub, as OllinOne's docs/app-package.md and
 * internal/oidcprovider describe it. Extend it when Trips needs more of the
 * Hub, and keep it as strict as the real one, which test/seam2 checks against.
 *
 * Like the real Hub it has two addresses: `origin`, which browsers visit, and
 * an inner one that only the App's server calls.
 */
export class StandInHub {
  /** The Hub's time. The `clock` fixture keeps it the same as the App's. */
  now = Date.now();
  /**
   * What a renewal meets: `answered` as usual, an `error` that says nothing
   * about the User, `silent` (no answer, nothing done), or `lost` (done, but
   * the answer never arrives).
   */
  renewals: "answered" | "error" | "silent" | "lost" = "answered";
  /** Milliseconds each renewal takes, so that several can overlap. */
  renewalTakes = 0;
  /** False while the Hub answers the App nothing at all. */
  up = true;
  /** How many renewals the App asked for. */
  renewalsAsked = 0;
  origin = "";
  appUrl = "";

  #inner = "";
  #servers: Server[] = [];
  #users = new Map<string, User>();
  #codes = new Map<string, SignInRequest>();
  #refreshTokens = new Map<string, { user: string; scope: string[] }>();
  #noticeKeys = generateKeyPairSync("ed25519");
  #tokenKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });

  static async start(): Promise<StandInHub> {
    const hub = new StandInHub();
    hub.origin = `http://hub.localhost:${await hub.#listen(hub.#visited)}`;
    hub.#inner = `http://127.0.0.1:${await hub.#listen(hub.#called)}`;
    return hub;
  }

  async stop() {
    for (const server of this.#servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  /** What the Hub tells an App at install. */
  environment(): Record<string, string> {
    return {
      OLLINONE_OIDC_ISSUER: `${this.origin}/oidc`,
      OLLINONE_OIDC_CLIENT_ID: manifest.id,
      OLLINONE_OIDC_CLIENT_SECRET: CLIENT_SECRET,
      OLLINONE_OIDC_DISCOVERY_URL: `${this.#inner}/oidc/.well-known/openid-configuration`,
      OLLINONE_NOTICE_KEY: Buffer.from(this.#noticeKeys.publicKey.export({ format: "jwk" }).x!, "base64url").toString(
        "base64",
      ),
    };
  }

  /** Adds a User and gives their id. */
  addUser(username: string): string {
    const id = `${1000 + this.#users.size}`;
    this.#users.set(id, { id, username, restricted: false });
    return id;
  }
  rename(id: string, username: string) {
    this.#users.get(id)!.username = username;
  }
  /** Keeps the User out of Trips: no sign-in, and no renewal. */
  restrict(id: string) {
    this.#users.get(id)!.restricted = true;
  }
  /** Deletes the User and every token of theirs. The notice comes a day later: `sendNotice`. */
  delete(id: string) {
    this.#users.delete(id);
    this.#forget(id);
  }
  /** How many sign-ins of the User the Hub would still renew. */
  signInsKept(id: string): number {
    return [...this.#refreshTokens.values()].filter((token) => token.user === id).length;
  }
  /** Where a browser goes to be signed in to the Hub as this User. */
  signInUrl(id: string): string {
    return `${this.origin}/sign-in-as/${id}`;
  }

  /** Sends the App a notice, signed as the Hub signs it unless told otherwise. */
  async sendNotice(
    notice: { type?: string; subject: string | undefined; app?: string },
    { signature, tamper = (body) => body }: { signature?: string | null; tamper?: (body: string) => string } = {},
  ): Promise<number> {
    const type = notice.type ?? "user.deleted";
    const body = JSON.stringify({
      id: `${type}/${notice.subject}`,
      type,
      app: notice.app ?? manifest.id,
      subject: notice.subject,
      deletedAt: new Date(this.now - 24 * 60 * MINUTE).toISOString(),
      sentAt: new Date(this.now).toISOString(),
    });
    const signed =
      signature === undefined
        ? sign(null, Buffer.from(body), this.#noticeKeys.privateKey).toString("base64")
        : signature;
    const response = await fetch(`${this.appUrl}${manifest.notices.endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(signed === null ? {} : { "OllinOne-Signature": signed }) },
      body: tamper(body),
    });
    return response.status;
  }

  // What browsers visit.
  #visited = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url!, this.origin);
    const query = url.searchParams;
    const redirect = (to: string | URL) => response.writeHead(302, { location: String(to) }).end();
    const refuse = (why: string) => response.writeHead(400).end(why);

    if (url.pathname.startsWith("/sign-in-as/")) {
      const id = url.pathname.split("/").pop();
      response.writeHead(200, {
        "set-cookie": `hub=${id}; Path=/; HttpOnly; SameSite=Lax`,
        "content-type": "text/html",
      });
      return response.end("<title>Your Hub</title>");
    }

    if (url.pathname === "/oidc/authorize") {
      const redirectUri = query.get("redirect_uri") ?? "";
      if (query.get("client_id") !== manifest.id) return refuse("unknown client");
      if (!manifest.oidc.redirectPaths.some((path) => this.appUrl + path === redirectUri))
        return refuse("unknown redirect_uri");
      const back = new URL(redirectUri);
      if (query.has("state")) back.searchParams.set("state", query.get("state")!);
      const scope = (query.get("scope") ?? "").split(" ");
      if (
        query.get("response_type") !== "code" ||
        query.get("code_challenge_method") !== "S256" ||
        !query.get("code_challenge") ||
        (query.get("response_mode") ?? "query") !== "query" ||
        !scope.includes("openid")
      ) {
        back.searchParams.set("error", "invalid_request");
        return redirect(back);
      }
      const user = this.#users.get(/(?:^|; )hub=([^;]+)/.exec(request.headers.cookie ?? "")?.[1] ?? "");
      if (!user)
        return response.writeHead(200, { "content-type": "text/html" }).end("<title>Sign in to your Hub</title>");
      if (user.restricted) {
        return response.writeHead(403, { "content-type": "text/html" }).end("<title>You can't open Trips</title>");
      }
      const code = secret();
      this.#codes.set(code, {
        redirectUri,
        nonce: query.get("nonce"),
        scope,
        challenge: query.get("code_challenge")!,
        user,
        expiresAt: this.now + MINUTE,
      });
      back.searchParams.set("code", code);
      return redirect(back);
    }

    if (url.pathname === "/oidc/end_session") {
      const user = this.#readIdToken(query.get("id_token_hint") ?? "");
      if (!user) return refuse("invalid id_token_hint");
      if (query.get("post_logout_redirect_uri") !== `${this.appUrl}/`)
        return refuse("unknown post_logout_redirect_uri");
      this.#forget(user);
      return redirect(`${this.appUrl}/`);
    }
    response.writeHead(404).end();
  };

  // What the App's server calls.
  #called = async (request: IncomingMessage, response: ServerResponse) => {
    const json = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (!this.up) return request.socket.destroy();

    if (request.url === "/oidc/.well-known/openid-configuration") {
      return json(200, {
        issuer: `${this.origin}/oidc`,
        authorization_endpoint: `${this.origin}/oidc/authorize`,
        end_session_endpoint: `${this.origin}/oidc/end_session`,
        token_endpoint: `${this.#inner}/oidc/oauth/token`,
        userinfo_endpoint: `${this.#inner}/oidc/userinfo`,
        revocation_endpoint: `${this.#inner}/oidc/revoke`,
        jwks_uri: `${this.#inner}/oidc/keys`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (request.url === "/oidc/keys") {
      const key = this.#tokenKeys.publicKey.export({ format: "jwk" });
      return json(200, { keys: [{ ...key, kid: "stand-in", use: "sig", alg: "RS256" }] });
    }

    const form = new URLSearchParams(Buffer.concat(await Array.fromAsync(request)).toString());
    const basic = Buffer.from((request.headers.authorization ?? "").replace("Basic ", ""), "base64").toString();
    if (basic !== `${manifest.id}:${CLIENT_SECRET}`) return json(401, { error: "invalid_client" });

    if (request.url === "/oidc/revoke") {
      this.#refreshTokens.delete(form.get("token") ?? "");
      return response.writeHead(200).end();
    }
    if (request.url !== "/oidc/oauth/token") return response.writeHead(404).end();

    if (form.get("grant_type") === "authorization_code") {
      const asked = this.#codes.get(form.get("code") ?? "");
      this.#codes.delete(form.get("code") ?? "");
      const challenge = createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url");
      if (
        !asked ||
        asked.expiresAt < this.now ||
        asked.redirectUri !== form.get("redirect_uri") ||
        asked.challenge !== challenge
      ) {
        return json(400, { error: "invalid_grant" });
      }
      return json(200, this.#tokens(asked.user, asked.scope, asked.nonce));
    }

    if (form.get("grant_type") === "refresh_token") {
      this.renewalsAsked++;
      await sleep(this.renewalTakes);
      if (this.renewals === "silent") return request.socket.destroy();
      if (this.renewals === "error") return json(500, { error: "server_error" });
      const token = this.#refreshTokens.get(form.get("refresh_token") ?? "");
      const user = this.#users.get(token?.user ?? "");
      // A restricted User's token stays, so that lifting the restriction is enough.
      if (!token || !user || user.restricted) return json(400, { error: "invalid_grant" });
      this.#refreshTokens.delete(form.get("refresh_token")!);
      const renewed = this.#tokens(user, token.scope, null);
      if (this.renewals === "lost") return request.socket.destroy();
      return json(200, renewed);
    }
    json(400, { error: "unsupported_grant_type" });
  };

  #tokens(user: User, scope: string[], nonce: string | null) {
    const refreshToken = scope.includes("offline_access") ? secret() : undefined;
    if (refreshToken) this.#refreshTokens.set(refreshToken, { user: user.id, scope });
    const issuedAt = Math.floor(this.now / 1000);
    return {
      access_token: secret(),
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_LASTS / 1000,
      refresh_token: refreshToken,
      id_token: signJwt(this.#tokenKeys.privateKey, {
        iss: `${this.origin}/oidc`,
        sub: user.id,
        aud: [manifest.id],
        iat: issuedAt,
        exp: issuedAt + 3600,
        ...(nonce ? { nonce } : {}),
        ...(scope.includes("profile") ? { preferred_username: user.username, name: user.username } : {}),
      }),
    };
  }

  #forget(user: string) {
    for (const [token, kept] of this.#refreshTokens) if (kept.user === user) this.#refreshTokens.delete(token);
  }

  /** The User an ID token names, even an expired one. */
  #readIdToken(jwt: string): string | undefined {
    const [header, payload, signature] = jwt.split(".");
    if (!header || !payload || !signature) return;
    const genuine = verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      this.#tokenKeys.publicKey,
      Buffer.from(signature, "base64url"),
    );
    return genuine ? JSON.parse(Buffer.from(payload, "base64url").toString()).sub : undefined;
  }

  async #listen(handle: (request: IncomingMessage, response: ServerResponse) => unknown): Promise<number> {
    const server = createServer((request, response) => void handle(request, response));
    this.#servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  }
}

const secret = () => randomBytes(24).toString("base64url");

function signJwt(key: KeyObject, claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${part({ alg: "RS256", kid: "stand-in", typ: "JWT" })}.${part(claims)}`;
  return `${signed}.${sign("sha256", Buffer.from(signed), key).toString("base64url")}`;
}
