import { hexclaveServerApp } from "./server";

/**
 * Middleware to verify Hexclave access tokens from the x-stack-access-token header
 * and return the authenticated user, or null if not authenticated.
 *
 * Usage in your backend endpoint:
 *   const user = await getHexclaveUser({ headers: request.headers });
 *   if (!user) return new Response("Unauthorized", { status: 401 });
 */
export async function getHexclaveUser(
  request: { headers: Record<string, string | null> | { get: (name: string) => string | null } }
) {
  try {
    const user = await hexclaveServerApp.getUser({ tokenStore: request });
    return user;
  } catch (error) {
    // Token verification failed or not provided
    return null;
  }
}

/**
 * REST API verification helper for Hexclave tokens
 * Use this if you prefer to verify tokens by calling Hexclave's REST endpoint
 * instead of JWT verification.
 *
 * Usage:
 *   const user = await verifyHexclaveToken(accessToken);
 */
export async function verifyHexclaveToken(accessToken: string) {
  try {
    const response = await fetch("https://api.hexclave.com/api/v1/users/me", {
      headers: {
        "x-stack-access-type": "server",
        "x-stack-project-id": process.env.HEXCLAVE_PROJECT_ID || "",
        "x-stack-secret-server-key": process.env.HEXCLAVE_SECRET_SERVER_KEY || "",
        "x-stack-access-token": accessToken,
      },
    });

    if (response.status === 200) {
      return await response.json();
    }

    return null;
  } catch (error) {
    console.error("Failed to verify Hexclave token:", error);
    return null;
  }
}
