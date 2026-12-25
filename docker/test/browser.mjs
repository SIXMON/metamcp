/**
 * Drives Chrome like a person would: controls are found by the role and name
 * a screen reader gives them, then clicked where they are on the screen. A
 * control without a name, or hidden by something else, therefore fails.
 * It only needs Node and Chrome (Chrome DevTools Protocol, over pipes).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROMES = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
const TIMEOUT_MS = Number(process.env.BROWSER_TIMEOUT_MS ?? 20_000);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Tries until it no longer throws. */
async function eventually(attempt) {
  const end = Date.now() + TIMEOUT_MS;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (Date.now() > end) throw error;
      await sleep(100);
    }
  }
}

export class Browser {
  #process;
  #profile = fs.mkdtempSync(path.join(os.tmpdir(), "metamcp-chrome-"));
  #waiting = new Map();
  #pages = new Map();
  #lastId = 0;

  constructor() {
    const chrome = CHROMES.find((file) => file && fs.existsSync(file));
    assert.ok(chrome, "Chrome was not found: set CHROME_PATH");
    this.#process = spawn(
      chrome,
      [
        "--headless=new",
        "--remote-debugging-pipe",
        `--user-data-dir=${this.#profile}`,
        "--no-first-run",
        "--disable-gpu",
        // Containers and CI machines forbid what its sandbox needs. It only
        // opens the MetaMCP under test.
        ...(process.env.CI ? ["--no-sandbox"] : []),
      ],
      { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
    );
    let buffer = "";
    this.#process.stdio[4].setEncoding("utf8").on("data", (chunk) => {
      const messages = (buffer + chunk).split("\0");
      buffer = messages.pop();
      for (const message of messages) this.#receive(JSON.parse(message));
    });
    this.#process.on("exit", () => {
      for (const { reject } of this.#waiting.values()) {
        reject(new Error("Chrome stopped"));
      }
    });
  }

  #receive({ id, sessionId, method, params, result, error }) {
    if (id === undefined) {
      if (method === "Runtime.executionContextsCleared") {
        this.#forget(sessionId);
      }
      this.#pages.get(sessionId)?.receive(method, params);
      return;
    }
    const waiting = this.#waiting.get(id);
    if (!waiting) return; // Too late
    this.#waiting.delete(id);
    const { resolve, reject, sent } = waiting;
    if (error) reject(new Error(`${sent}: ${error.message}`));
    else resolve(result);
  }

  /** Another page has replaced the one these were asked about. */
  #forget(sessionId) {
    for (const [id, waiting] of this.#waiting) {
      const aboutPage = /^(Runtime|DOM|Accessibility)\./.test(waiting.sent);
      if (waiting.sessionId !== sessionId || !aboutPage) continue;
      this.#waiting.delete(id);
      waiting.reject(new Error(`${waiting.sent}: the page has changed`));
    }
  }

  send(method, params = {}, sessionId = undefined) {
    const id = ++this.#lastId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new Error(`${method}: Chrome does not answer`));
      }, TIMEOUT_MS);
      const settle = (done) => (value) => {
        clearTimeout(timer);
        done(value);
      };
      this.#waiting.set(id, {
        resolve: settle(resolve),
        reject: settle(reject),
        sent: method,
        sessionId,
      });
      this.#process.stdio[3].write(
        `${JSON.stringify({ id, method, params, sessionId })}\0`,
      );
    });
  }

  async open(base) {
    const { targetId } = await this.send("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await this.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const page = new Page(base, (method, params) =>
      this.send(method, params, sessionId),
    );
    this.#pages.set(sessionId, page);
    for (const domain of ["Page", "Runtime", "Log", "DOM", "Accessibility"]) {
      await this.send(`${domain}.enable`, {}, sessionId);
    }
    await page.resize(1280);
    return page;
  }

  async close() {
    const exited = new Promise((resolve) => this.#process.on("exit", resolve));
    // Asked to close, it can take several seconds
    this.#process.kill("SIGKILL");
    await exited;
    fs.rmSync(this.#profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

class Page {
  /** Errors the browser reported, such as exceptions and failed requests */
  errors = [];

  constructor(base, send) {
    this.base = base;
    this.send = send;
  }

  receive(method, params) {
    if (method === "Runtime.exceptionThrown") {
      const { text, exception } = params.exceptionDetails;
      this.errors.push(exception?.description ?? text);
    } else if (
      method === "Runtime.consoleAPICalled" &&
      params.type === "error"
    ) {
      this.errors.push(
        params.args
          .map((arg) => arg.value ?? arg.description ?? "")
          .join(" ")
          .slice(0, 500),
      );
    } else if (method === "Log.entryAdded" && params.entry.level === "error") {
      this.errors.push(`${params.entry.text} ${params.entry.url ?? ""}`);
    }
  }

  async go(address) {
    const { errorText } = await this.send("Page.navigate", {
      url: this.base + address,
    });
    assert.ok(!errorText, `${address}: ${errorText}`);
    await eventually(async () =>
      assert.equal(await this.run("document.readyState"), "complete"),
    );
  }

  /** Runs an expression in the page. */
  async run(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(
        exceptionDetails.exception?.description ?? exceptionDetails.text,
      );
    }
    return result.value;
  }

  path = () => this.run("location.pathname + location.search");
  text = () => this.run("document.body.innerText");

  /** Below 768 px, the browser says it is a phone. */
  resize(width, height = 900) {
    return this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
  }

  /** Everything a screen reader reads: [{ role, name, id }] */
  async accessibleElements() {
    const { nodes } = await this.send("Accessibility.getFullAXTree");
    return nodes
      .filter(({ ignored }) => !ignored)
      .map(({ role, name, backendDOMNodeId }) => ({
        role: role?.value,
        name: name?.value ?? "",
        id: backendDOMNodeId,
      }));
  }

  /** The only control of this role and name. */
  async #find(role, name) {
    const candidates = (await this.accessibleElements()).filter(
      (element) => element.role === role,
    );
    const found = candidates.filter((element) =>
      name instanceof RegExp ? name.test(element.name) : element.name === name,
    );
    assert.equal(
      found.length,
      1,
      `${found.length} ${role} named ${name}, among: ${candidates.map((element) => element.name).join(" | ")}`,
    );
    return found[0].id;
  }

  async #on(id, declaration) {
    const { object } = await this.send("DOM.resolveNode", {
      backendNodeId: id,
    });
    const { result } = await this.send("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: declaration,
      awaitPromise: true,
      returnByValue: true,
    });
    return result.value;
  }

  async click(role, name) {
    const { x, y } = await eventually(async () => {
      // Found again each time: the page may have been drawn again since
      const place = await this.#on(
        await this.#find(role, name),
        `async function () {
          this.scrollIntoView({ block: "center", behavior: "instant" });
          const before = this.getBoundingClientRect();
          await new Promise((resolve) => setTimeout(resolve, 60));
          const box = this.getBoundingClientRect();
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          const top = document.elementFromPoint(x, y);
          return {
            x, y,
            still: before.x === box.x && before.y === box.y,
            enabled: !this.matches(":disabled, [aria-disabled=true]"),
            reachable: this.contains(top) || Boolean(top?.closest("label")?.contains(this)),
          };
        }`,
      );
      // A dialog that opens grows, then again when its lists are loaded
      assert.ok(place.still, `the ${role} named ${name} keeps moving`);
      assert.ok(place.enabled, `the ${role} named ${name} is disabled`);
      assert.ok(place.reachable, `the ${role} named ${name} is covered`);
      return place;
    });
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        button: type === "mouseMoved" ? "none" : "left",
        clickCount: 1,
      });
    }
  }

  /** Replaces what a field contains. */
  async fill(name, value) {
    await this.click("textbox", name);
    await this.#on(
      await this.#find("textbox", name),
      "function () { this.select(); }",
    );
    await this.send("Input.insertText", { text: value });
  }

  /** Waits until the page has stopped loading and changing. */
  async settled() {
    let before;
    await eventually(async () => {
      const text = await this.text();
      const loading = await this.run(
        "Boolean(document.querySelector('[aria-busy=true], [data-slot=skeleton]'))",
      );
      const stable = text === before && text.trim() !== "" && !loading;
      before = text;
      if (!stable) await sleep(200);
      assert.ok(stable, "the page keeps loading");
    });
  }

  /** Waits for a text to be on the page. */
  async see(expected) {
    const has = (text) =>
      expected instanceof RegExp
        ? expected.test(text)
        : text.includes(expected);
    await eventually(async () => {
      const text = await this.text();
      assert.ok(has(text), `not on the page: ${expected}`);
    });
  }

  async notSee(expected) {
    await eventually(async () =>
      assert.ok(
        !(await this.text()).includes(expected),
        `still on the page: ${expected}`,
      ),
    );
  }

  async screenshot(file) {
    const { data } = await this.send("Page.captureScreenshot");
    fs.writeFileSync(file, Buffer.from(data, "base64"));
  }
}
