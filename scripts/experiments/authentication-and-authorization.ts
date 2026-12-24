/**
 * Reproducible numbers for
 * `content/system-design/networking-and-security/authentication-and-authorization.md`.
 *
 * Run: `node scripts/experiments/authentication-and-authorization.ts`
 *
 * 1. Credential size: the bytes a client sends on every request for an opaque
 *    session identifier and for the same claims as a signed JWT (RFC 7519) with
 *    HS256, ES256, and RS256 (2048-bit). Signatures have fixed lengths, so the
 *    sizes do not depend on the keys generated here.
 * 2. Worked example: lookups per second with a server-side session against
 *    refreshes per second with five-minute self-contained access tokens, and the
 *    extra bytes per second the tokens cost.
 *
 * Deterministic: fixed claims and a fixed time; only key material is random,
 * and it does not change any length.
 */
import {
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";

const b64url = (data: string | Buffer) =>
  Buffer.from(data).toString("base64url");

const NOW = 1_795_000_000;
const CLAIMS = {
  iss: "https://id.shop.example",
  sub: "user-48213",
  aud: "orders-api",
  iat: NOW,
  exp: NOW + 300,
  scope: "orders:read orders:write",
};

function jwt(alg: string, signer: (input: string) => Buffer) {
  const head = b64url(JSON.stringify({ alg, typ: "JWT", kid: "2026-11" }));
  const body = b64url(JSON.stringify(CLAIMS));
  const input = `${head}.${body}`;
  return `${input}.${b64url(signer(input))}`;
}

const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const sizes = {
  "Session ID (256-bit)": b64url(randomBytes(32)).length,
  "JWT, HS256": jwt("HS256", input =>
    createHmac("sha256", randomBytes(32)).update(input).digest(),
  ).length,
  "JWT, ES256": jwt("ES256", input =>
    sign("sha256", Buffer.from(input), {
      key: ec.privateKey,
      dsaEncoding: "ieee-p1363",
    }),
  ).length,
  "JWT, RS256": jwt("RS256", input =>
    sign("sha256", Buffer.from(input), rsa.privateKey),
  ).length,
};

console.log("1. Credential sent on every request (characters = bytes)");
for (const [name, size] of Object.entries(sizes)) {
  console.log(`   ${name.padEnd(22)} ${size}`);
}

const ACTIVE_USERS = 400_000;
const PEAK_RPS = 20_000;
const LIFETIME_MIN = 5;

const refreshesPerUserHour = 60 / LIFETIME_MIN;
const refreshRps = (ACTIVE_USERS * refreshesPerUserHour) / 3600;
const extraBytes =
  PEAK_RPS * (sizes["JWT, ES256"] - sizes["Session ID (256-bit)"]);

console.log("\n2. Worked example");
console.log(`   session lookups per second       ${PEAK_RPS}`);
console.log(`   refreshes per user per hour      ${refreshesPerUserHour}`);
console.log(`   refreshes per second             ${Math.round(refreshRps)}`);
console.log(`   extra request bytes per second   ${extraBytes}`);
console.log(
  `   extra megabits per second        ${((extraBytes * 8) / 1e6).toFixed(1)}`,
);
