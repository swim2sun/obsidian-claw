/**
 * Antigravity OAuth flow for Obsidian Pi Agent.
 *
 * Antigravity provides free access to Gemini 3, Claude, and GPT-OSS models
 * via Google Cloud Code Assist. Authentication uses OAuth 2.0 with PKCE.
 *
 * On desktop (Electron): Uses a local HTTP server for the OAuth callback.
 * On mobile: Not supported (requires node:http).
 *
 * Reference: pi-mono/packages/ai/src/utils/oauth/google-antigravity.ts
 */

import { Platform } from "obsidian";
import type { AntigravityCredentials } from "@/types";

// ─── OAuth Configuration ───────────────────────────────────────────────

const decode = (s: string) => atob(s);
const CLIENT_ID = decode(
  "MTA3MTAwNjA2MDU5MS10bWhzc2luMmgyMWxjcmUyMzV2dG9sb2poNGc0MDNlcC5hcHBzLmdvb2dsZXVzZXJjb250ZW50LmNvbQ=="
);
const CLIENT_SECRET = decode("R09DU1BYLUs1OEZXUjQ4NkxkTEoxbUxCOHNYQzR6NnFEQWY=");
const REDIRECT_URI = "http://localhost:51121/oauth-callback";
const CALLBACK_PORT = 51121;

const SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/experimentsandconfigs",
];

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_PROJECT_ID = "rising-fact-p41fc";

// ─── PKCE Utilities (Web Crypto API — works in Electron) ───────────────

function base64urlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function generatePKCE(): Promise<{ verifier: string; challenge: string }> {
  const verifierBytes = new Uint8Array(32);
  crypto.getRandomValues(verifierBytes);
  const verifier = base64urlEncode(verifierBytes);

  const encoder = new TextEncoder();
  const data = encoder.encode(verifier);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const challenge = base64urlEncode(new Uint8Array(hashBuffer));

  return { verifier, challenge };
}

// ─── Local Callback Server (Electron desktop only) ─────────────────────

interface CallbackResult {
  code: string;
  state: string;
}

async function startCallbackServer(
  signal?: AbortSignal
): Promise<{
  waitForCode: () => Promise<CallbackResult | null>;
  close: () => void;
}> {
  if (Platform.isMobile) {
    throw new Error("Antigravity OAuth is not supported on mobile. Please use desktop Obsidian.");
  }

  // Dynamically require node:http (available in Electron)
  const http = require("node:http") as typeof import("node:http");

  return new Promise((resolve, reject) => {
    let result: CallbackResult | null = null;
    let resolved = false;

    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "", `http://localhost:${CALLBACK_PORT}`);

      if (url.pathname === "/oauth-callback") {
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const error = url.searchParams.get("error");

        if (error) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            `<html><head><meta charset="utf-8"></head><body style="font-family:system-ui;text-align:center;padding:40px">
              <h1>❌ Authentication Failed</h1>
              <p>Error: ${error}</p>
              <p>You can close this window.</p>
            </body></html>`
          );
          return;
        }

        if (code && state) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            `<html><head><meta charset="utf-8"></head><body style="font-family:system-ui;text-align:center;padding:40px">
              <h1>✅ Authentication Successful</h1>
              <p>You can close this window and return to Obsidian.</p>
              <script>setTimeout(() => window.close(), 2000)</script>
            </body></html>`
          );
          result = { code, state };
        } else {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            `<html><head><meta charset="utf-8"></head><body style="font-family:system-ui;text-align:center;padding:40px">
              <h1>❌ Authentication Failed</h1>
              <p>Missing authorization code.</p>
            </body></html>`
          );
        }
      } else {
        res.writeHead(404);
        res.end();
      }
    });

    server.on("error", (err: Error) => {
      reject(new Error(`Failed to start OAuth callback server: ${err.message}`));
    });

    server.listen(CALLBACK_PORT, "127.0.0.1", () => {
      resolve({
        waitForCode: async () => {
          const sleep = () => new Promise<void>((r) => setTimeout(r, 100));
          // Wait up to 5 minutes for callback
          const timeout = Date.now() + 5 * 60 * 1000;
          while (!result && Date.now() < timeout) {
            if (signal?.aborted) return null;
            await sleep();
          }
          return result;
        },
        close: () => {
          server.close();
        },
      });
    });
  });
}

// ─── OAuth Token Exchange ──────────────────────────────────────────────

async function exchangeCodeForTokens(
  code: string,
  verifier: string
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code,
      grant_type: "authorization_code",
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Token exchange failed: ${error}`);
  }

  const data = (await response.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };

  if (!data.refresh_token) {
    throw new Error("No refresh token received. Please try again.");
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in,
  };
}

// ─── Token Refresh ─────────────────────────────────────────────────────

export async function refreshAntigravityToken(
  credentials: AntigravityCredentials
): Promise<AntigravityCredentials> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Token refresh failed: ${error}`);
  }

  const data = (await response.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
  };

  return {
    refreshToken: data.refresh_token || credentials.refreshToken,
    accessToken: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000 - 5 * 60 * 1000, // 5 min buffer
    projectId: credentials.projectId,
    email: credentials.email,
  };
}

// ─── Node.js HTTPS Helper (bypasses Electron CORS) ────────────────────

/**
 * Make an HTTPS request using Node.js `https` module.
 * This bypasses Chromium's CORS restrictions in Electron's renderer.
 */
function httpsRequest(
  url: string,
  options: {
    method: string;
    headers: Record<string, string>;
    body?: string;
  }
): Promise<{ status: number; body: string }> {
  const https = require("node:https") as typeof import("node:https");
  const urlObj = new URL(url);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: urlObj.hostname,
        path: urlObj.pathname + urlObj.search,
        method: options.method,
        headers: options.headers,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        res.on("end", () => {
          resolve({ status: res.statusCode || 0, body });
        });
        res.on("error", reject);
      }
    );

    req.on("error", reject);
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

// ─── Project Discovery ─────────────────────────────────────────────────

interface LoadCodeAssistPayload {
  cloudaicompanionProject?: string | { id?: string };
}

async function discoverProject(accessToken: string): Promise<string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    "User-Agent": "google-api-nodejs-client/9.15.1",
    "X-Goog-Api-Client": "google-cloud-sdk vscode_cloudshelleditor/0.1",
    "Client-Metadata": JSON.stringify({
      ideType: "IDE_UNSPECIFIED",
      platform: "PLATFORM_UNSPECIFIED",
      pluginType: "GEMINI",
    }),
  };

  const endpoints = [
    "https://cloudcode-pa.googleapis.com",
    "https://daily-cloudcode-pa.sandbox.googleapis.com",
  ];

  const body = JSON.stringify({
    metadata: {
      ideType: "IDE_UNSPECIFIED",
      platform: "PLATFORM_UNSPECIFIED",
      pluginType: "GEMINI",
    },
  });

  for (const endpoint of endpoints) {
    try {
      const response = await httpsRequest(`${endpoint}/v1internal:loadCodeAssist`, {
        method: "POST",
        headers,
        body,
      });

      if (response.status === 200) {
        const data = JSON.parse(response.body) as LoadCodeAssistPayload;
        if (typeof data.cloudaicompanionProject === "string" && data.cloudaicompanionProject) {
          return data.cloudaicompanionProject;
        }
        if (
          data.cloudaicompanionProject &&
          typeof data.cloudaicompanionProject === "object" &&
          data.cloudaicompanionProject.id
        ) {
          return data.cloudaicompanionProject.id;
        }
      }
    } catch {
      // Try next endpoint
    }
  }

  return DEFAULT_PROJECT_ID;
}

// ─── User Info ─────────────────────────────────────────────────────────

async function getUserEmail(accessToken: string): Promise<string | undefined> {
  try {
    const response = await httpsRequest("https://www.googleapis.com/oauth2/v1/userinfo?alt=json", {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 200) {
      const data = JSON.parse(response.body) as { email?: string };
      return data.email;
    }
  } catch {
    // Email is optional
  }
  return undefined;
}

// ─── Check if token needs refresh ──────────────────────────────────────

export function isTokenExpired(credentials: AntigravityCredentials): boolean {
  return Date.now() >= credentials.expiresAt;
}

/**
 * Ensure we have a valid access token, refreshing if needed.
 * Returns updated credentials if refreshed, or the same if still valid.
 */
export async function ensureValidToken(
  credentials: AntigravityCredentials
): Promise<AntigravityCredentials> {
  if (!isTokenExpired(credentials)) {
    return credentials;
  }
  return refreshAntigravityToken(credentials);
}

// ─── Main Login Flow ───────────────────────────────────────────────────

export interface LoginProgress {
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

/**
 * Perform the full Antigravity OAuth login flow.
 *
 * 1. Start local callback server (desktop only)
 * 2. Generate PKCE challenge
 * 3. Open browser for Google OAuth
 * 4. Wait for callback with auth code
 * 5. Exchange code for tokens
 * 6. Discover project ID
 * 7. Get user email
 *
 * Returns credentials to be stored in plugin settings.
 */
export async function loginAntigravity(
  options?: LoginProgress
): Promise<AntigravityCredentials> {
  const { onProgress, signal } = options || {};

  onProgress?.("Starting OAuth flow...");

  // 1. Generate PKCE
  const { verifier, challenge } = await generatePKCE();

  // 2. Start callback server
  onProgress?.("Starting local callback server...");
  const server = await startCallbackServer(signal);

  try {
    // 3. Build auth URL
    const authParams = new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: "code",
      redirect_uri: REDIRECT_URI,
      scope: SCOPES.join(" "),
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: verifier,
      access_type: "offline",
      prompt: "consent",
    });

    const authUrl = `${AUTH_URL}?${authParams.toString()}`;

    // 4. Open browser
    onProgress?.("Opening browser for authentication...");
    window.open(authUrl);

    // 5. Wait for callback
    onProgress?.("Waiting for authentication...");
    const result = await server.waitForCode();

    if (!result) {
      throw new Error("Authentication timed out or was cancelled.");
    }

    // Verify state (CSRF protection)
    if (result.state !== verifier) {
      throw new Error("OAuth state mismatch — possible CSRF attack.");
    }

    // 6. Exchange code for tokens
    onProgress?.("Exchanging authorization code...");
    const tokens = await exchangeCodeForTokens(result.code, verifier);

    // 7. Get user email
    onProgress?.("Getting user info...");
    const email = await getUserEmail(tokens.accessToken);

    // 8. Discover project
    onProgress?.("Discovering project...");
    const projectId = await discoverProject(tokens.accessToken);

    onProgress?.(`Authenticated as ${email || "unknown"} (project: ${projectId})`);

    return {
      refreshToken: tokens.refreshToken,
      accessToken: tokens.accessToken,
      expiresAt: Date.now() + tokens.expiresIn * 1000 - 5 * 60 * 1000,
      projectId,
      email,
    };
  } finally {
    server.close();
  }
}
