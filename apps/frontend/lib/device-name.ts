// The first match wins: most browsers also claim to be the ones below them
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\b(OPR|Opera)\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(Firefox|FxiOS)\//, "Firefox"],
  [/\b(Chrome|CriOS|Chromium)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bMac OS X\b/, "macOS"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bLinux\b/, "Linux"],
];

const nameIn = (names: [RegExp, string][], userAgent: string) =>
  names.find(([pattern]) => pattern.test(userAgent))?.[1];

/** What someone calls the browser a session was opened in. */
export function deviceName(userAgent: string | null): {
  browser?: string;
  system?: string;
  isPhone: boolean;
} {
  const text = userAgent ?? "";
  return {
    browser: nameIn(BROWSERS, text),
    system: nameIn(SYSTEMS, text),
    isPhone: /\b(iPhone|Mobile)\b/.test(text),
  };
}
