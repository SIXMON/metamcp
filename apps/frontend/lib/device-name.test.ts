import { expect, it } from "vitest";

import { deviceName } from "./device-name";

it.each([
  [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
    { browser: "Chrome", system: "macOS", isPhone: false },
  ],
  [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
    { browser: "Edge", system: "Windows", isPhone: false },
  ],
  [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1",
    { browser: "Safari", system: "iPhone", isPhone: true },
  ],
  [
    "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0",
    { browser: "Firefox", system: "Linux", isPhone: false },
  ],
  ["curl/8.7.1", { browser: undefined, system: undefined, isPhone: false }],
  [null, { browser: undefined, system: undefined, isPhone: false }],
])("names %s", (userAgent, name) => {
  expect(deviceName(userAgent)).toEqual(name);
});
