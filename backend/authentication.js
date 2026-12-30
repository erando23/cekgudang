module.exports = function authentication({db,crypto,SESSION_SECRET,SESSION_COOKIE,SESSION_TTL_MS,IS_PRODUCTION,LOGIN_WINDOW_MS,LOGIN_MAX_ATTEMPTS,loginAttempts}) {
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, storedPassword) {
  const [, salt, storedHash] = String(storedPassword || "").split("$");
  if (!salt || !storedHash) return false;
  const actualHash = crypto.scryptSync(String(password), salt, 64);
  const expectedHash = Buffer.from(storedHash, "hex");
  return actualHash.length === expectedHash.length && crypto.timingSafeEqual(actualHash, expectedHash);
}

function createSessionToken(userId, now = Date.now(), version = 0) {
  const payload = Buffer.from(JSON.stringify({ userId, version, loggedInAt: new Date(now).toISOString(), exp: now + SESSION_TTL_MS })).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function readSessionToken(token, now = Date.now()) {
  try {
    const [payload, signature] = String(token || "").split(".");
    if (!payload || !signature) return null;
    const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
    const actualBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) return null;
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number(session.userId) > 0 && Number(session.exp) > now ? session : null;
  } catch {
    return null;
  }
}

function requestSession(request) {
  const cookies = Object.fromEntries(
    String(request.headers.cookie || "")
      .split(";")
      .map((cookie) => cookie.trim().split("="))
      .filter(([name]) => name),
  );
  return readSessionToken(cookies[SESSION_COOKIE]);
}

function setSessionCookie(response, token) {
  const secure = IS_PRODUCTION ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}${secure}`);
}

function clearSessionCookie(response) {
  const secure = IS_PRODUCTION ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
}

async function authenticatedUser(request, revisionQuery) {
  const session = requestSession(request);
  if (!session) return null;
  const lookup = {
    sql: "SELECT id, name, username, role FROM users WHERE id = ? AND active = 1 AND session_version = ?",
    args: [session.userId, session.version ?? -1],
  };
  const [result,snapshot]=revisionQuery ? await db.batch([lookup,revisionQuery],"read") : [await db.execute(lookup)];
  const row = result.rows[0];
  return row
    ? { session, snapshot, user: { id: Number(row.id), name: row.name, username: row.username, role: row.role } }
    : null;
}

function loginAttemptKey(request, username) {
  // ponytail: in-memory limiter is enough for one instance; use a shared store when scaling horizontally.
  return `${request.socket.remoteAddress || "unknown"}:${username.toLowerCase()}`;
}

function loginRateLimit(request, username) {
  const key = loginAttemptKey(request, username);
  const now = Date.now();
  const current = loginAttempts.get(key);
  if (!current || current.resetAt <= now) {
    loginAttempts.set(key, { count: 0, resetAt: now + LOGIN_WINDOW_MS });
    return { allowed: true, key };
  }
  return { allowed: current.count < LOGIN_MAX_ATTEMPTS, key, retryAfter: Math.ceil((current.resetAt - now) / 1000) };
}

function recordLoginFailure(key) {
  const current = loginAttempts.get(key) || { count: 0, resetAt: Date.now() + LOGIN_WINDOW_MS };
  current.count += 1;
  loginAttempts.set(key, current);
}

  return {hashPassword,verifyPassword,createSessionToken,readSessionToken,setSessionCookie,clearSessionCookie,authenticatedUser,loginRateLimit,recordLoginFailure,requestSession};
};
