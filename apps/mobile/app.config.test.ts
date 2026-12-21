import { afterEach, expect, it, vi } from "vite-plus/test";

import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";

const ACCOUNT_ENV = [
  "T3CODE_HOSTED_APP_URL",
  "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "T3CODE_EAS_PROJECT_ID",
  "T3CODE_EAS_OWNER",
  "T3CODE_MOBILE_UPDATES_ENABLED",
] as const;

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () =>
    Object.fromEntries(
      ["APP_VARIANT", ...ACCOUNT_ENV].flatMap((name) =>
        process.env[name] === undefined ? [] : [[name, process.env[name]]],
      ),
    ),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined, env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  for (const name of ACCOUNT_ENV) vi.stubEnv(name, env[name]);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "dev.tare.tare3"],
  ["production", "dev.tare.tare3"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
    `${config.ios?.appleTeamId}.${identifier}`,
  );
  expect(assetLinks.map((link) => link.target.package_name)).toContain(identifier);
});

it("builds signed out and local-only, with none of T3's accounts, when nothing is configured", async () => {
  const config = await loadConfig("production");
  const serialized = JSON.stringify(config);
  expect(serialized).not.toContain("t3.codes");
  expect(serialized).not.toContain("pingdotgg");
  expect(serialized).not.toContain("d763fcb8-d37c-41ea-a773-b54a0ab4a454");
  expect(config.owner).toBeUndefined();
  expect(config.extra?.eas?.projectId).toBeUndefined();
  expect(config.updates?.enabled).toBe(false);
  expect(config.updates?.url).toBeUndefined();
  expect(config.ios?.associatedDomains).toEqual([]);
  expect(config.android?.intentFilters).toEqual([]);
  expect(config.extra?.clerk).toEqual({ publishableKey: null, jwtTemplate: null });
  expect(config.extra?.relay).toEqual({ url: null });
  expect(config.extra?.observability?.tracesUrl).toBeNull();
});

it("uses the user's own accounts when they are configured", async () => {
  const config = await loadConfig("production", {
    T3CODE_HOSTED_APP_URL: "https://app.example.com",
    // The base64 of `clerk.example.com$`.
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_live_${btoa("clerk.example.com$")}`,
    T3CODE_EAS_PROJECT_ID: "00000000-0000-4000-8000-000000000000",
    T3CODE_EAS_OWNER: "example-owner",
    T3CODE_MOBILE_UPDATES_ENABLED: "1",
  });
  expect(config.owner).toBe("example-owner");
  expect(config.extra?.eas?.projectId).toBe("00000000-0000-4000-8000-000000000000");
  expect(config.updates).toMatchObject({
    enabled: true,
    url: "https://u.expo.dev/00000000-0000-4000-8000-000000000000",
  });
  expect(config.ios?.associatedDomains).toEqual([
    "applinks:clerk.example.com",
    "webcredentials:clerk.example.com",
    "applinks:app.example.com",
  ]);
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host: "app.example.com", pathPrefix: "/threads/" },
  ]);
});
