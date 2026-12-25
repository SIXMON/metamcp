/**
 * Goes through a new MetaMCP in a browser, from the first account to a tool
 * called by a client, then looks at every page on a phone and a computer.
 * The database must be empty: the first account becomes the administrator.
 * Usage: node check-browser.mjs <base url>
 * CHROME_PATH says where Chrome is, TOOLS_SERVER where MetaMCP finds
 * tools-server.mjs.
 */
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Browser } from "./browser.mjs";

const [base] = process.argv.slice(2);
const toolsServer = process.env.TOOLS_SERVER ?? "/test/tools-server.mjs";
const LOCALES = path.resolve(
  import.meta.dirname,
  "../../apps/frontend/public/locales",
);
const read = (language, name) =>
  JSON.parse(
    fs.readFileSync(path.join(LOCALES, language, `${name}.json`), "utf8"),
  );

/** A text of the interface. */
function t(key, values = {}, language = "en") {
  const [name, rest] = key.split(":");
  const text = rest
    .split(".")
    .reduce((node, part) => node?.[part], read(language, name));
  assert.equal(typeof text, "string", `no such text: ${key}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, value) => values[value]);
}

const email = "admin@example.test";
const password = randomBytes(18).toString("base64url");
const browser = new Browser();
const page = await browser.open(base);

async function step(name, action) {
  const start = Date.now();
  try {
    await action();
  } catch (error) {
    const screenshot = path.join(os.tmpdir(), "metamcp-browser-failure.png");
    await page.screenshot(screenshot).catch(() => {});
    console.log(
      [
        `✗ ${name}`,
        `on ${await page.path()} (${screenshot}):`,
        await page.text(),
        ...page.errors.slice(-5),
      ].join("\n"),
    );
    throw error;
  }
  console.log(`✓ ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
}

/** Reads a list of the API as the person signed in. */
const list = (route) =>
  page.run(
    `fetch("/trpc/frontend.${route}")
      .then((response) => response.json())
      .then(({ result }) => result.data.data ?? result.data)`,
  );

/** Changes something through the API as the person signed in. */
async function api(route, input) {
  const { error, result } = await page.run(
    `fetch("/trpc/frontend.${route}", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: ${JSON.stringify(JSON.stringify(input))},
    }).then((response) => response.json())`,
  );
  assert.ok(result?.data.success, JSON.stringify(error ?? result?.data));
  return result.data.data;
}

let key;
/** What an MCP client does. */
async function client(method, params = {}) {
  let session;
  const send = async (message) => {
    const response = await fetch(`${base}/metamcp/tools/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${key}`,
        ...(session && { "mcp-session-id": session }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
    });
    const text = await response.text();
    assert.ok(response.ok, `${message.method}: ${response.status} ${text}`);
    session ??= response.headers.get("mcp-session-id");
    return text && JSON.parse(text.replace(/^[^{]*/, "")).result;
  };
  await send({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "check-browser", version: "1.0.0" },
    },
  });
  await send({ method: "notifications/initialized" });
  return send({ id: 2, method, params });
}
const exposedTools = async () =>
  (await client("tools/list")).tools.map(({ name }) => name).sort();

/** The code an authenticator app shows for a secret (RFC 6238). */
function codeFor(secret) {
  const bits = [...secret]
    .map((letter) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(letter)
        .toString(2)
        .padStart(5, "0"),
    )
    .join("");
  const bytes = bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const number = hash.readUInt32BE(hash.at(-1) & 0xf) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

/**
 * What is wrong with the page shown, whatever it is about: controls a screen
 * reader cannot name, content out of the window, texts not translated.
 */
async function defects() {
  const unnamed = (await page.accessibleElements())
    .filter(
      ({ role, name }) =>
        /^(button|link|textbox|searchbox|combobox|checkbox|switch|radio|tab|dialog|menuitem)$/.test(
          role,
        ) && !name.trim(),
    )
    .map(({ role }) => `${role} without a name`);
  const visible = await page.run(`(() => {
    const found = [];
    const scrolls = (node) => {
      for (let at = node; at && at !== document.body; at = at.parentElement) {
        if (getComputedStyle(at).overflowX !== "visible") return true;
      }
      return false;
    };
    if (document.documentElement.scrollWidth > innerWidth) {
      found.push("the page is wider than the window");
    }
    for (const node of document.querySelectorAll("main *, [role=dialog] *")) {
      const { right, width, height } = node.getBoundingClientRect();
      if (width && height && right > innerWidth + 1 && !scrolls(node.parentElement)) {
        found.push("out of the window: " + node.outerHTML.slice(0, 120));
      }
    }
    for (const tab of document.querySelectorAll("[role=tab]")) {
      const list = tab.closest("[role=tablist]").getBoundingClientRect();
      const { right, bottom } = tab.getBoundingClientRect();
      if (right > list.right + 1 || bottom > list.bottom + 1) {
        found.push("a tab out of its bar: " + tab.textContent);
      }
    }
    return found;
  })()`);
  const names = fs
    .readdirSync(path.join(LOCALES, "en"))
    .map((file) => file.replace(".json", ""));
  const rawTexts = (await page.text()).match(
    new RegExp(`\\{\\{|\\b(${names.join("|")}):[a-z]\\w*(\\.\\w+)*`, "g"),
  );
  return [...unnamed, ...visible, ...(rawTexts ?? [])];
}

try {
  await step("The first person creates an account", async () => {
    await page.go("/en/register");
    await page.fill(t("auth:name"), "Admin");
    await page.fill(t("auth:email"), email);
    await page.fill(t("auth:password"), password);
    await page.fill(t("auth:confirmPassword"), password);
    await page.click("button", t("auth:createAccountButton"));
    await page.see(t("home:setup.title"));
  });

  await step("The session holds, however much the app is used", async () => {
    const statuses = await page.run(
      `Promise.all(
        Array.from({ length: 150 }, () =>
          fetch("/trpc/frontend.account.get").then(({ status }) => status),
        ),
      )`,
    );
    assert.deepEqual([...new Set(statuses)], [200]);
  });

  await step("The assistant takes a server to a client", async () => {
    await page.click("link", t("home:setup.start"));
    await page.fill(t("mcp-servers:name"), "tools");
    await page.fill(t("mcp-servers:command"), "node");
    await page.fill(t("mcp-servers:args"), toolsServer);
    await page.click("button", t("home:wizard.addAndTest"));
    await page.see(t("home:wizard.works.other", { name: "tools", count: 2 }));
    await page.click("button", t("home:wizard.continue"));
    await page.click("button", t("home:wizard.publish"));
    await page.see(t("home:wizard.waiting"));
    [key] = /sk_mt_\w+/.exec(await page.text());
    const { content } = await client("tools/call", {
      name: "tools__echo",
      arguments: { text: "hello" },
    });
    assert.equal(content[0].text, "hello");
    await page.see(t("home:wizard.called"));
    await page.click("link", t("home:wizard.finish"));
    await page.see(t("home:nothing"));
  });

  let namespace, server, brokenServer;
  await step("A tool can be hidden from clients", async () => {
    assert.deepEqual(await exposedTools(), ["tools__echo", "tools__shout"]);
    await page.go("/en/namespaces");
    await page.click("link", "tools");
    await page.click("switch", t("namespaces:tools.toggle", { name: "shout" }));
    await page.see(t("namespaces:tools.enabledCount", { count: 1, total: 2 }));
    assert.deepEqual(await exposedTools(), ["tools__echo"]);
    namespace = await page.path();
  });

  await step("A new tool waits for approval", async () => {
    await page.click("button", t("common:edit"));
    await page.click("switch", t("namespaces:policy.review"));
    await page.click("button", t("common:saveChanges"));
    await page.see(t("namespaces:policy.reviewed"));

    [server] = await list("mcpServers.list");
    await api("mcpServers.update", {
      uuid: server.uuid,
      name: "tools",
      type: "STDIO",
      command: "node",
      args: [toolsServer],
      env: { NEW_TOOL: "surprise" },
    });
    await page.go(namespace);
    await page.see(t("namespaces:reviews.title.one", { count: 1 }));
    assert.deepEqual(await exposedTools(), ["tools__echo"]);
    await page.click(
      "button",
      t("namespaces:reviews.acceptTool", { name: "surprise" }),
    );
    await page.notSee(t("namespaces:reviews.title.one", { count: 1 }));
    assert.deepEqual(await exposedTools(), ["tools__echo", "tools__surprise"]);
  });

  await step("A server that does not start says why", async () => {
    // Before it is asked anything, and once it is
    for (const [name, args, cause] of [
      ["broken", ["/nonexistent.mjs"], "Cannot find module '/nonexistent.mjs'"],
      [
        "quitter",
        [
          "-e",
          `process.stdin.once("data", () => { console.error("no licence"); process.exit(3); })`,
        ],
        "no licence",
      ],
    ]) {
      brokenServer = await api("mcpServers.create", {
        name,
        type: "STDIO",
        command: "node",
        args,
      });
      await page.go(`/en/mcp-servers/${brokenServer.uuid}`);
      await page.see(t("mcp-servers:health.failing"));
      await page.see(cause);
    }
    await page.go("/en");
    await page.see("broken");
  });

  await step("The inspector calls a tool", async () => {
    await page.go(`/en/mcp-inspector?server=${server.uuid}`);
    await page.click("button", t("inspector:toolsComponent.listTools"));
    await page.click("button", "echo");
    await page.fill(/^text/, "from the inspector");
    await page.click("button", t("inspector:toolsComponent.callTool"));
    await page.see("from the inspector");
  });

  await step("A code is asked for after the password", async () => {
    await page.go("/en/account");
    await page.click("button", t("account:twoFactor.enable"));
    await page.fill(t("account:password.current"), password);
    await page.click("button", t("account:twoFactor.continue"));
    await page.see(t("account:twoFactor.cannotScan"));
    const secret = await page.run(
      `document.querySelector("[role=dialog] details code").textContent`,
    );
    await page.fill(t("account:twoFactor.appCode"), codeFor(secret));
    await page.click("button", t("account:twoFactor.enable"));
    await page.click("button", t("account:twoFactor.codesKept"));

    await page.click("button", t("navigation:accountMenu", { name: "Admin" }));
    await page.click("menuitem", t("auth:signOut"));
    await page.fill(t("auth:email"), email);
    await page.fill(t("auth:password"), password);
    await page.click("button", t("auth:signIn"));
    await page.fill(t("account:twoFactor.appCode"), codeFor(secret));
    await page.click("button", t("auth:signIn"));
    await page.see(t("home:toDeal"));
  });

  await step("Every page fits its window and names its controls", async () => {
    await api("admin.groups.create", { name: "Support" });
    const group = (await list("admin.groups.list")).find(
      ({ name }) => name === "Support",
    );
    const pages = [
      "",
      "/setup",
      "/search",
      "/mcp-servers",
      `/mcp-servers/${server.uuid}`,
      `/mcp-servers/${brokenServer.uuid}`,
      "/mcp-servers/templates",
      "/updates",
      "/namespaces",
      namespace.replace("/en", ""),
      "/endpoints",
      `/mcp-inspector?server=${server.uuid}`,
      "/api-keys",
      "/usage",
      "/audit-logs",
      "/live-logs",
      "/account",
      "/settings",
      "/admin/users",
      "/admin/groups",
      `/admin/groups/${group.uuid}`,
      "/admin/roles",
      "/admin/sso",
      "/admin/activity",
    ];
    const found = [];
    for (const address of pages) {
      await page.go(`/fr${address}`);
      for (const width of [375, 1024, 1280]) {
        await page.resize(width);
        // Until what it loads is there
        await page.settled();
        for (const defect of await defects()) {
          found.push(`${address || "/"} at ${width} px: ${defect}`);
        }
      }
    }
    assert.deepEqual(found, []);
  });

  await step("Every dialog fits a phone and names its controls", async () => {
    const dialogs = [
      ["/mcp-servers", "mcp-servers:addServer"],
      ["/mcp-servers", "mcp-servers:import.importJson"],
      [`/mcp-servers/${server.uuid}`, "common:edit"],
      [`/mcp-servers/${server.uuid}`, "access:share.action"],
      ["/namespaces", "namespaces:createNamespace"],
      [namespace.replace("/en", ""), "common:edit"],
      ["/endpoints", "endpoints:createEndpoint"],
      ["/endpoints", "endpoints:list.connect"],
      ["/api-keys", "api-keys:createApiKey"],
      ["/account", "account:password.change"],
      ["/admin/users", "admin:users.add"],
      ["/admin/groups", "admin:groups.create"],
    ];
    await page.resize(375);
    const found = [];
    for (const [address, button] of dialogs) {
      await page.go(`/fr${address}`);
      await page.click("button", t(button, {}, "fr"));
      await page.settled();
      assert.ok(
        await page.run(`Boolean(document.querySelector("[role=dialog]"))`),
        `${button} opens nothing`,
      );
      for (const defect of await defects()) {
        found.push(`${address}, ${button}: ${defect}`);
      }
    }
    assert.deepEqual(found, []);
  });

  await step("The browser reported no error", async () => {
    // The servers that stop as soon as they are started
    const expected =
      /\/mcp-proxy\/server\/|Session not found|closed the connection/;
    assert.deepEqual(
      page.errors.filter((error) => !expected.test(error)),
      [],
    );
  });
  console.log("Browser checks passed");
} finally {
  await browser.close();
}
