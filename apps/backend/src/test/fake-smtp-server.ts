import net from "node:net";

/** The few SMTP commands it takes to receive a message, unencrypted. */
export class FakeSmtpServer {
  readonly mails: { to: string; body: string }[] = [];
  private readonly server = net.createServer((socket) => {
    let to = "";
    let body: string[] | null = null;
    let pending = "";
    const reply = (line: string) => socket.write(`${line}\r\n`);
    reply("220 fake");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      const lines = (pending + chunk.toString("utf8")).split("\r\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (body) {
          if (line !== ".") {
            body.push(line);
            continue;
          }
          this.mails.push({ to, body: decodeQuotedPrintable(body) });
          body = null;
        } else if (line.startsWith("RCPT TO:")) {
          to = line.slice("RCPT TO:<".length, line.indexOf(">"));
        } else if (line === "DATA") {
          body = [];
          reply("354 go on");
          continue;
        }
        reply("250 ok");
      }
    });
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", resolve),
    );
    return `smtp://127.0.0.1:${(this.server.address() as net.AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server.close(resolve));
  }
}

function decodeQuotedPrintable(lines: string[]): string {
  const bytes = lines
    .join("\n")
    .replace(/=\n/g, "")
    .replace(/=([0-9A-F]{2})/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
  return Buffer.from(bytes, "latin1").toString("utf8");
}
