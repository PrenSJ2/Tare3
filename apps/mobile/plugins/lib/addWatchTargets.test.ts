import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { IOSConfig } from "expo/config-plugins";
import { afterEach, expect, it } from "vite-plus/test";

import { addWatchTargets, watchTargetId } from "./addWatchTargets.cjs";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

function fixtureProject() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "tare-watch-"));
  roots.push(root);
  const project = NodePath.join(root, "ios", "App.xcodeproj");
  NodeFS.mkdirSync(project, { recursive: true });
  NodeFS.copyFileSync(
    NodePath.join(import.meta.dirname, "__fixtures__", "minimal.pbxproj"),
    NodePath.join(project, "project.pbxproj"),
  );
  return root;
}

const unquote = (value: string | undefined) => value?.replace(/^"(.*)"$/, "$1");

const options = {
  files: {
    TareWatch: ["Assets.xcassets", "Info.plist", "TareWatch.entitlements", "TareWatchApp.swift"],
    TareWatchComplication: ["Info.plist", "NeedsYouComplication.swift"],
    TareWatchShared: ["NeedsYouSnapshot.swift"],
  },
  bundleIdentifier: "dev.tare.tare3.watchkitapp",
  companionBundleIdentifier: "dev.tare.tare3",
  appGroup: "group.dev.tare.tare3",
  developmentTeam: "4579TV9PFJ",
  marketingVersion: "2.6.2",
  buildNumber: "1",
  displayName: "Tare3",
};

it("adds the watch app and complication, embedded in the iPhone app, once", () => {
  const root = fixtureProject();
  const project = IOSConfig.XcodeUtils.getPbxproj(root);
  addWatchTargets(project, options);
  addWatchTargets(project, options);
  const written = project.writeSync();
  NodeFS.writeFileSync(NodePath.join(root, "ios", "App.xcodeproj", "project.pbxproj"), written);

  // What was written parses again, as Xcode and the next prebuild will read it.
  const reread = IOSConfig.XcodeUtils.getPbxproj(root);
  const targets = reread.pbxNativeTargetSection();
  const names = Object.entries(targets)
    .filter(([key]) => !key.endsWith("_comment"))
    .map(([, target]) => (target as { name: string }).name);
  expect(names).toEqual(["App", "TareWatchComplication", "TareWatch"]);

  const watch = targets[watchTargetId("TareWatch")] as {
    productType: string;
    dependencies: unknown[];
  };
  expect(unquote(watch.productType)).toBe("com.apple.product-type.application");
  expect(watch.dependencies).toHaveLength(1);

  const settings = Object.values(reread.pbxXCBuildConfigurationSection())
    .filter(
      (entry): entry is { buildSettings: Record<string, string> } => typeof entry === "object",
    )
    .map((entry) => entry.buildSettings)
    .filter((entry) => entry.SDKROOT === "watchos");
  expect(settings).toHaveLength(4);
  expect(new Set(settings.map((entry) => entry.DEVELOPMENT_TEAM))).toEqual(new Set(["4579TV9PFJ"]));
  expect(new Set(settings.map((entry) => unquote(entry.PRODUCT_BUNDLE_IDENTIFIER)))).toEqual(
    new Set(["dev.tare.tare3.watchkitapp", "dev.tare.tare3.watchkitapp.complication"]),
  );
  expect(settings.every((entry) => entry.WATCHOS_DEPLOYMENT_TARGET === "10.0")).toBe(true);

  // The iPhone app copies the watch app into Watch/ and builds it first.
  expect(written.match(/Embed Watch Content \*\/ = \{/g)).toHaveLength(1);
  expect(written).toContain('dstPath = "$(CONTENTS_FOLDER_PATH)/Watch";');
  const app = Object.values(targets).find(
    (target) => (target as { name?: string }).name === "App",
  ) as { dependencies: unknown[] };
  expect(app.dependencies).toHaveLength(1);
});
