import type { AttentionItem } from "@repo/zod-types";

import type { Language } from "../mail/languages";

/**
 * What alerts say. Why a server failed is not part of it: it can hold secrets,
 * and alerts go through mail servers and chat services. The link leads to it.
 */

type Texts = {
  /** What sums up several problems */
  subject: (count: number) => string;
  serverError: (name: string) => string;
  serverAuth: (name: string) => string;
  vulnerability: (name: string, count: number, version?: string) => string;
  update: (name: string, version: string) => string;
  toolsReview: (name: string, count: number) => string;
  keyExpires: (name: string, date: string) => string;
  keyExpired: (name: string) => string;
  /** Before the link to the settings of these alerts */
  settings: string;
  test: string;
};

const TEXTS: Record<Language, Texts> = {
  en: {
    subject: (count) => `${count} things to look at`,
    serverError: (name) => `The MCP server "${name}" no longer works.`,
    serverAuth: (name) =>
      `The MCP server "${name}" refuses its credentials: connect it again.`,
    vulnerability: (name, count, version) =>
      `The version of the MCP server "${name}" has ${count === 1 ? "a known vulnerability" : `${count} known vulnerabilities`}.${version ? ` Version ${version} is available.` : ""}`,
    update: (name, version) =>
      `Version ${version} of the MCP server "${name}" is available.`,
    toolsReview: (name, count) =>
      `${count === 1 ? "1 new or changed tool waits" : `${count} new or changed tools wait`} for your approval in the namespace "${name}".`,
    keyExpires: (name, date) => `The API key "${name}" expires on ${date}.`,
    keyExpired: (name) => `The API key "${name}" has expired.`,
    settings: "Choose what you are told about:",
    test: "This is a test: MetaMCP can send you alerts here.",
  },
  fr: {
    subject: (count) => `${count} points à regarder`,
    serverError: (name) => `Le serveur MCP « ${name} » ne fonctionne plus.`,
    serverAuth: (name) =>
      `Le serveur MCP « ${name} » refuse ses identifiants : reconnectez-le.`,
    vulnerability: (name, count, version) =>
      `La version du serveur MCP « ${name} » a ${count === 1 ? "une vulnérabilité connue" : `${count} vulnérabilités connues`}.${version ? ` La version ${version} est disponible.` : ""}`,
    update: (name, version) =>
      `La version ${version} du serveur MCP « ${name} » est disponible.`,
    toolsReview: (name, count) =>
      `${count === 1 ? "1 outil nouveau ou modifié attend" : `${count} outils nouveaux ou modifiés attendent`} votre accord dans l'espace de noms « ${name} ».`,
    keyExpires: (name, date) => `La clé API « ${name} » expire le ${date}.`,
    keyExpired: (name) => `La clé API « ${name} » a expiré.`,
    settings: "Choisissez ce dont vous êtes prévenu :",
    test: "Ceci est un test : MetaMCP peut vous envoyer des alertes ici.",
  },
  es: {
    subject: (count) => `${count} asuntos que revisar`,
    serverError: (name) => `El servidor MCP «${name}» ha dejado de funcionar.`,
    serverAuth: (name) =>
      `El servidor MCP «${name}» rechaza sus credenciales: vuelve a conectarlo.`,
    vulnerability: (name, count, version) =>
      `La versión del servidor MCP «${name}» tiene ${count === 1 ? "una vulnerabilidad conocida" : `${count} vulnerabilidades conocidas`}.${version ? ` La versión ${version} está disponible.` : ""}`,
    update: (name, version) =>
      `La versión ${version} del servidor MCP «${name}» está disponible.`,
    toolsReview: (name, count) =>
      `${count === 1 ? "1 herramienta nueva o modificada espera" : `${count} herramientas nuevas o modificadas esperan`} tu aprobación en el espacio de nombres «${name}».`,
    keyExpires: (name, date) => `La clave API «${name}» caduca el ${date}.`,
    keyExpired: (name) => `La clave API «${name}» ha caducado.`,
    settings: "Elige de qué se te avisa:",
    test: "Esto es una prueba: MetaMCP puede enviarte alertas aquí.",
  },
  pt: {
    subject: (count) => `${count} pontos para verificar`,
    serverError: (name) => `O servidor MCP "${name}" parou de funcionar.`,
    serverAuth: (name) =>
      `O servidor MCP "${name}" recusa suas credenciais: conecte-o novamente.`,
    vulnerability: (name, count, version) =>
      `A versão do servidor MCP "${name}" tem ${count === 1 ? "uma vulnerabilidade conhecida" : `${count} vulnerabilidades conhecidas`}.${version ? ` A versão ${version} está disponível.` : ""}`,
    update: (name, version) =>
      `A versão ${version} do servidor MCP "${name}" está disponível.`,
    toolsReview: (name, count) =>
      `${count === 1 ? "1 ferramenta nova ou alterada aguarda" : `${count} ferramentas novas ou alteradas aguardam`} sua aprovação no namespace "${name}".`,
    keyExpires: (name, date) => `A chave de API "${name}" expira em ${date}.`,
    keyExpired: (name) => `A chave de API "${name}" expirou.`,
    settings: "Escolha sobre o que você é avisado:",
    test: "Isto é um teste: o MetaMCP pode enviar alertas para você aqui.",
  },
  ko: {
    subject: (count) => `확인할 항목 ${count}개`,
    serverError: (name) =>
      `MCP 서버 "${name}"이(가) 더 이상 작동하지 않습니다.`,
    serverAuth: (name) =>
      `MCP 서버 "${name}"이(가) 자격 증명을 거부합니다. 다시 연결하세요.`,
    vulnerability: (name, count, version) =>
      `MCP 서버 "${name}"의 버전에 알려진 취약점이 ${count}개 있습니다.${version ? ` 버전 ${version}을(를) 사용할 수 있습니다.` : ""}`,
    update: (name, version) =>
      `MCP 서버 "${name}"의 버전 ${version}을(를) 사용할 수 있습니다.`,
    toolsReview: (name, count) =>
      `네임스페이스 "${name}"에서 새롭거나 변경된 도구 ${count}개가 승인을 기다리고 있습니다.`,
    keyExpires: (name, date) => `API 키 "${name}"이(가) ${date}에 만료됩니다.`,
    keyExpired: (name) => `API 키 "${name}"이(가) 만료되었습니다.`,
    settings: "받을 알림 선택:",
    test: "테스트입니다. MetaMCP가 여기로 알림을 보낼 수 있습니다.",
  },
  zh: {
    subject: (count) => `有 ${count} 项需要处理`,
    serverError: (name) => `MCP 服务器“${name}”已无法工作。`,
    serverAuth: (name) => `MCP 服务器“${name}”拒绝了其凭据：请重新连接。`,
    vulnerability: (name, count, version) =>
      `MCP 服务器“${name}”的版本有 ${count} 个已知漏洞。${version ? `版本 ${version} 已可用。` : ""}`,
    update: (name, version) => `MCP 服务器“${name}”的版本 ${version} 已可用。`,
    toolsReview: (name, count) =>
      `命名空间“${name}”中有 ${count} 个新增或更改的工具等待您批准。`,
    keyExpires: (name, date) => `API 密钥“${name}”将于 ${date} 到期。`,
    keyExpired: (name) => `API 密钥“${name}”已到期。`,
    settings: "选择您要接收的通知：",
    test: "这是一条测试消息：MetaMCP 可以在此向您发送提醒。",
  },
};

/** What tells a problem from another one of the same kind and subject. */
export function alertKey(item: AttentionItem, now = new Date()): string {
  const key = `${item.kind}:${item.subject.uuid}`;
  switch (item.kind) {
    case "update":
      return `${key}:${item.version}`;
    case "vulnerability":
      return `${key}:${item.count}`;
    case "tools_review":
      // More tools to review are worth another message
      return `${key}:${item.since}`;
    case "api_key_expiry":
      return `${key}:${new Date(item.expiresAt ?? 0) <= now ? "expired" : "soon"}`;
    default:
      return key;
  }
}

export type AlertLine = { item: AttentionItem; text: string; url: string };

export type Alert = {
  subject: string;
  lines: AlertLine[];
  footer: string;
  settingsUrl: string;
};

function sentence(item: AttentionItem, language: Language): string {
  const texts = TEXTS[language];
  const { name } = item.subject;
  switch (item.kind) {
    case "server_error":
      return texts.serverError(name);
    case "server_auth":
      return texts.serverAuth(name);
    case "vulnerability":
      return texts.vulnerability(name, item.count ?? 1, item.version);
    case "update":
      return texts.update(name, item.version ?? "");
    case "tools_review":
      return texts.toolsReview(name, item.count ?? 1);
    case "api_key_expiry": {
      const expiry = new Date(item.expiresAt ?? 0);
      return expiry <= new Date()
        ? texts.keyExpired(name)
        : texts.keyExpires(
            name,
            new Intl.DateTimeFormat(language, {
              dateStyle: "long",
              timeZone: "UTC",
            }).format(expiry),
          );
    }
  }
}

function pathOf({ kind, subject }: AttentionItem): string {
  switch (kind) {
    case "tools_review":
      return `namespaces/${subject.uuid}`;
    case "api_key_expiry":
      return "api-keys";
    default:
      return `mcp-servers/${subject.uuid}`;
  }
}

const pageUrl = (path: string, language: Language): string =>
  new URL(
    `/${language}/${path}`,
    process.env.APP_URL || "http://localhost:12008",
  ).toString();

/** Mails and chats mix the messages of many programs. */
const titled = (text: string): string => `MetaMCP: ${text}`;

export function alertAbout(items: AttentionItem[], language: Language): Alert {
  const lines = items.map((item) => ({
    item,
    text: sentence(item, language),
    url: pageUrl(pathOf(item), language),
  }));
  return {
    subject: titled(
      lines.length === 1
        ? lines[0].text
        : TEXTS[language].subject(lines.length),
    ),
    lines,
    footer: TEXTS[language].settings,
    settingsUrl: pageUrl("account", language),
  };
}

export function testAlert(language: Language): Alert {
  const { test, settings } = TEXTS[language];
  return {
    subject: titled(test),
    lines: [],
    footer: settings,
    settingsUrl: pageUrl("account", language),
  };
}

/** The alert as plain text: the body of a mail, or a message in a chat. */
export function alertText(alert: Alert): string {
  const [line, ...others] = alert.lines;
  if (line && others.length === 0) return `${alert.subject}\n${line.url}`;
  return [
    alert.subject,
    ...alert.lines.map(({ text, url }) => `${text}\n${url}`),
  ].join("\n\n");
}
