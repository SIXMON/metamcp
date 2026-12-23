import type { Mail } from "./mailer";

/** How long a link to choose a new password works. */
export const RESET_LINK_MINUTES = 60;

type Texts = {
  subject: string;
  reset: (minutes: number) => string;
  ssoOnly: string;
  ignore: string;
};

const TEXTS = {
  en: {
    subject: "Choose a new MetaMCP password",
    reset: (minutes) =>
      `Open this link to choose a new password for your MetaMCP account. It works once, for ${minutes} minutes:`,
    ssoOnly:
      "Your MetaMCP account has no password: sign in with your organization's single sign-on instead:",
    ignore: "If you did not ask for this, ignore this message.",
  },
  fr: {
    subject: "Choisissez un nouveau mot de passe MetaMCP",
    reset: (minutes) =>
      `Ouvrez ce lien pour choisir un nouveau mot de passe pour votre compte MetaMCP. Il fonctionne une seule fois, pendant ${minutes} minutes :`,
    ssoOnly:
      "Votre compte MetaMCP n'a pas de mot de passe : connectez-vous avec l'authentification unique de votre organisation :",
    ignore: "Si vous n'avez rien demandé, ignorez ce message.",
  },
  es: {
    subject: "Elige una nueva contraseña de MetaMCP",
    reset: (minutes) =>
      `Abre este enlace para elegir una nueva contraseña para tu cuenta de MetaMCP. Funciona una sola vez, durante ${minutes} minutos:`,
    ssoOnly:
      "Tu cuenta de MetaMCP no tiene contraseña: entra con el inicio de sesión único de tu organización:",
    ignore: "Si no lo has pedido, ignora este mensaje.",
  },
  pt: {
    subject: "Escolha uma nova senha do MetaMCP",
    reset: (minutes) =>
      `Abra este link para escolher uma nova senha para sua conta do MetaMCP. Ele funciona uma única vez, por ${minutes} minutos:`,
    ssoOnly:
      "Sua conta do MetaMCP não tem senha: entre com o login único da sua organização:",
    ignore: "Se você não pediu isso, ignore esta mensagem.",
  },
  ko: {
    subject: "MetaMCP 새 비밀번호 설정",
    reset: (minutes) =>
      `이 링크를 열어 MetaMCP 계정의 새 비밀번호를 설정하세요. 링크는 ${minutes}분 동안 한 번만 사용할 수 있습니다:`,
    ssoOnly:
      "이 MetaMCP 계정에는 비밀번호가 없습니다. 조직의 통합 로그인(SSO)으로 로그인하세요:",
    ignore: "요청하지 않으셨다면 이 메시지를 무시하세요.",
  },
  zh: {
    subject: "设置新的 MetaMCP 密码",
    reset: (minutes) =>
      `打开此链接，为您的 MetaMCP 账户设置新密码。链接仅可使用一次，${minutes} 分钟内有效：`,
    ssoOnly: "您的 MetaMCP 账户没有密码，请使用组织的单点登录：",
    ignore: "如果这不是您本人的请求，请忽略此邮件。",
  },
} satisfies Record<string, Texts>;

type Language = keyof typeof TEXTS;

/** The language of the page the request came from: "/fr/reset-password". */
export function languageOf(path: string | null): Language {
  const language = path?.split("/")[1] ?? "";
  return Object.hasOwn(TEXTS, language) ? (language as Language) : "en";
}

/**
 * The answer to "I forgot my password". The token travels in the fragment of
 * the link, which browsers keep out of requests, hence out of proxy logs.
 */
export function passwordResetMail(options: {
  to: string;
  appUrl: string;
  language: Language;
  /** Unset for an account that only signs in with SSO */
  token?: string;
}): Mail {
  const texts: Texts = TEXTS[options.language];
  const page = (path: string) =>
    new URL(`/${options.language}/${path}`, options.appUrl).toString();
  const [text, link] = options.token
    ? [
        texts.reset(RESET_LINK_MINUTES),
        `${page("reset-password")}#token=${encodeURIComponent(options.token)}`,
      ]
    : [texts.ssoOnly, page("login")];
  return {
    to: options.to,
    subject: texts.subject,
    text: `${text}\n\n${link}\n\n${texts.ignore}\n`,
  };
}
