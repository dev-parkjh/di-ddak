export type BrowserIdentity = {
  userAgent: string;
  platform: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string; mobile?: boolean };
};

export function isMobileBrowser(browser: BrowserIdentity): boolean {
  const platform = browser.userAgentData?.platform || browser.platform;
  return browser.userAgentData?.mobile === true ||
    /android|iphone|ipad|ipod|\bios\b/i.test(browser.userAgent + ' ' + platform) ||
    (/mac/i.test(platform) && (browser.maxTouchPoints ?? 0) > 1);
}
