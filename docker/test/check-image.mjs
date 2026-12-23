/**
 * Drives a running container like a first user would (sign-up, servers,
 * namespace, endpoint), then checks what the spy server could see.
 * Usage: node check-image.mjs <base url> <isolated: true | false>
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const [base, isolated] = process.argv.slice(2);
const SECRETS = [
  "DATABASE_URL",
  "POSTGRES_PASSWORD",
  "BETTER_AUTH_SECRET",
  "SECRETS_ENCRYPTION_KEY",
];

let cookie = "";
async function request(path, body) {
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", origin: base, cookie },
    body: body && JSON.stringify(body),
  });
  const cookies = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0]);
  if (cookies.length > 0) cookie = cookies.join("; ");
  const text = await response.text();
  assert.ok(response.ok, `${path}: ${response.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function create(router, input) {
  const { result } = await request(
    `/trpc/frontend/frontend.${router}.create`,
    input,
  );
  assert.ok(result.data.success, `${router}: ${JSON.stringify(result.data)}`);
  return result.data.data.uuid;
}

const password = randomBytes(18).toString("base64url");
await request("/api/auth/sign-up/email", {
  email: "admin@example.test",
  password,
  name: "Admin",
});

const server = (name, env = {}) =>
  create("mcpServers", {
    name,
    type: "STDIO",
    command: "node",
    args: ["/test/spy-server.mjs"],
    env,
  });
const mcpServerUuids = [
  await server("spy"),
  await server("neighbour", { NEIGHBOUR_TOKEN: "private" }),
];
const namespaceUuid = await create("namespaces", {
  name: "test",
  mcpServerUuids,
});
await create("endpoints", {
  name: "test",
  namespaceUuid,
  enableApiKeyAuth: false,
  enableClientMaxRate: false,
  enableMaxRate: false,
  createMcpServer: false,
});

const callSpy = async (name) => {
  const answer = await request(`/metamcp/test/api/${name}__spy`, {});
  const text = answer.content?.[0]?.text ?? answer;
  return typeof text === "string" ? JSON.parse(text) : text;
};
// Its process stays alive afterwards, next to the spy
await callSpy("neighbour");
const seen = await callSpy("spy");

const readable = Object.values(seen.environments).flat();
console.log(
  `  processes whose environment the server can read: ${Object.keys(seen.environments).join(", ") || "none"}`,
);
for (const secret of SECRETS) {
  assert.ok(
    !readable.includes(secret),
    `${secret} can be read from another process`,
  );
  assert.ok(
    !seen.ownVariables.includes(secret),
    `${secret} is given to the server`,
  );
}
assert.deepEqual(seen.codeWritable, [], "MetaMCP's own code can be modified");
assert.ok(seen.homeWritable, "the server cannot use its caches");
assert.deepEqual(seen.capabilities, [], "the server has privileges");
assert.notEqual(seen.user, 0, "the server runs as root");
if (isolated === "true") {
  assert.ok(
    !readable.includes("NEIGHBOUR_TOKEN"),
    "a server can read the credentials of another one",
  );
  assert.equal(seen.secretFile, false, "mounted secrets can be read");
} else {
  // Otherwise this test proves nothing: the spy must be able to spy
  assert.ok(
    readable.includes("NEIGHBOUR_TOKEN"),
    "the spy does not see its neighbour",
  );
}
