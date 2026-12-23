import nodemailer from "nodemailer";

export type Mail = { to: string; subject: string; text: string };

/** MetaMCP only sends mail once SMTP_URL is set (smtp://user:pass@host:587). */
export function isMailConfigured(): boolean {
  return Boolean(process.env.SMTP_URL?.trim());
}

function sender(): string {
  const { hostname } = new URL(process.env.APP_URL || "http://localhost");
  return process.env.SMTP_FROM?.trim() || `MetaMCP <no-reply@${hostname}>`;
}

export async function sendMail(mail: Mail): Promise<void> {
  const transport = nodemailer.createTransport({
    url: process.env.SMTP_URL?.trim(),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    await transport.sendMail({ from: sender(), ...mail });
  } finally {
    transport.close();
  }
}
