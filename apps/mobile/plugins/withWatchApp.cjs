"use strict";

// The Tare3 Apple Watch app. Its SwiftUI sources live in apps/mobile/watch; prebuild copies them
// into ios/ and adds the watch app and its complication as targets of the iPhone app's project,
// embedded in the iPhone app, with a shared TareWatch scheme. The phone side of the link is the
// t3-watch-connectivity module.

const fs = require("fs");
const path = require("path");
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");
const {
  addWatchTargets,
  watchTargetId,
  WATCH_TARGET,
  COMPLICATION_TARGET,
  SHARED_GROUP,
} = require("./lib/addWatchTargets.cjs");

// Every target this project signs belongs to this team, and only this team.
const DEVELOPMENT_TEAM = "4579TV9PFJ";

/** Source folder in apps/mobile/watch → folder (and group) in ios/. */
const FOLDERS = {
  TareWatch: WATCH_TARGET,
  TareWatchComplication: COMPLICATION_TARGET,
  Shared: SHARED_GROUP,
};

function sourceRoot(projectRoot) {
  return path.join(projectRoot, "watch");
}

function listFiles(projectRoot) {
  const files = {};
  for (const [source, folder] of Object.entries(FOLDERS)) {
    files[folder] = fs
      .readdirSync(path.join(sourceRoot(projectRoot), source))
      .filter((name) => !name.startsWith("."))
      .sort();
  }
  return files;
}

function schemeXml(projectName) {
  const reference = `<BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "${watchTargetId(WATCH_TARGET)}"
               BuildableName = "${WATCH_TARGET}.app"
               BlueprintName = "${WATCH_TARGET}"
               ReferencedContainer = "container:${projectName}.xcodeproj">
            </BuildableReference>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme
   LastUpgradeVersion = "1600"
   version = "1.7">
   <BuildAction
      parallelizeBuildables = "YES"
      buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry
            buildForTesting = "YES"
            buildForRunning = "YES"
            buildForProfiling = "YES"
            buildForArchiving = "YES"
            buildForAnalyzing = "YES">
            ${reference}
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <LaunchAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      launchStyle = "0"
      useCustomWorkingDirectory = "NO"
      ignoresPersistentStateOnLaunch = "NO"
      debugDocumentVersioning = "YES"
      debugServiceExtension = "internal"
      allowLocationSimulation = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
         ${reference}
      </BuildableProductRunnable>
   </LaunchAction>
   <ArchiveAction
      buildConfiguration = "Release"
      revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
`;
}

function withWatchFiles(config) {
  return withDangerousMod(config, [
    "ios",
    (cfg) => {
      const { projectRoot, platformProjectRoot, projectName } = cfg.modRequest;
      for (const [source, folder] of Object.entries(FOLDERS)) {
        const destination = path.join(platformProjectRoot, folder);
        fs.rmSync(destination, { recursive: true, force: true });
        fs.cpSync(path.join(sourceRoot(projectRoot), source), destination, { recursive: true });
      }
      const schemes = path.join(
        platformProjectRoot,
        `${projectName}.xcodeproj`,
        "xcshareddata",
        "xcschemes",
      );
      fs.mkdirSync(schemes, { recursive: true });
      fs.writeFileSync(path.join(schemes, `${WATCH_TARGET}.xcscheme`), schemeXml(projectName));
      return cfg;
    },
  ]);
}

function withWatchTargets(config) {
  return withXcodeProject(config, (cfg) => {
    const ios = cfg.ios ?? {};
    if (ios.appleTeamId !== undefined && ios.appleTeamId !== DEVELOPMENT_TEAM) {
      throw new Error(`withWatchApp: the watch app signs with team ${DEVELOPMENT_TEAM} only.`);
    }
    const companion = ios.bundleIdentifier;
    if (!companion) throw new Error("withWatchApp: ios.bundleIdentifier is required.");
    addWatchTargets(cfg.modResults, {
      files: listFiles(cfg.modRequest.projectRoot),
      bundleIdentifier: `${companion}.watchkitapp`,
      companionBundleIdentifier: companion,
      appGroup: `group.${companion}`,
      developmentTeam: DEVELOPMENT_TEAM,
      marketingVersion: cfg.version ?? "1.0.0",
      buildNumber: ios.buildNumber ?? "1",
      displayName: cfg.name,
    });
    return cfg;
  });
}

module.exports = function withWatchApp(config) {
  return withWatchTargets(withWatchFiles(config));
};
