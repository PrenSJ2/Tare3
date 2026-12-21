"use strict";

// Adds the Apple Watch app (a single-target watchOS app) and its WidgetKit complication to the
// Xcode project, and embeds the watch app in the iPhone app so they build and ship together.
// Object ids are derived from fixed names, so running prebuild twice changes nothing and the
// shared scheme can name the target before the project is written.

const crypto = require("crypto");

const WATCH_TARGET = "TareWatch";
const COMPLICATION_TARGET = "TareWatchComplication";
const SHARED_GROUP = "TareWatchShared";

function id(key) {
  return crypto
    .createHash("md5")
    .update(`tare-watch:${key}`)
    .digest("hex")
    .slice(0, 24)
    .toUpperCase();
}

const quote = (value) =>
  /^[A-Za-z0-9_./-]+$/.test(String(value)) ? String(value) : JSON.stringify(String(value));

function fileType(name) {
  if (name.endsWith(".swift")) return "sourcecode.swift";
  if (name.endsWith(".plist")) return "text.plist.xml";
  if (name.endsWith(".entitlements")) return "text.plist.entitlements";
  if (name.endsWith(".xcassets")) return "folder.assetcatalog";
  return "text";
}

function put(objects, isa, uuid, value, comment) {
  objects[isa] ??= {};
  objects[isa][uuid] = { isa, ...value };
  if (comment !== undefined) objects[isa][`${uuid}_comment`] = comment;
}

function phaseName(phase) {
  return phase === "PBXSourcesBuildPhase"
    ? "Sources"
    : phase === "PBXResourcesBuildPhase"
      ? "Resources"
      : "Frameworks";
}

/** `opts.files` lists each copied folder's files by folder name; see withWatchApp.cjs. */
function addWatchTargets(proj, opts) {
  const objects = proj.hash.project.objects;
  const project = objects.PBXProject[proj.getFirstProject().uuid];
  if (project.targets.some((target) => target.value === id(`target:${WATCH_TARGET}`))) return;

  const mainTarget = proj.getFirstTarget();

  // Source folders, as groups under the project's main group.
  const fileRefs = {};
  for (const [folder, names] of Object.entries(opts.files)) {
    const children = names.map((name) => {
      const uuid = id(`file:${folder}/${name}`);
      fileRefs[`${folder}/${name}`] = uuid;
      put(
        objects,
        "PBXFileReference",
        uuid,
        { lastKnownFileType: fileType(name), path: quote(name), sourceTree: '"<group>"' },
        name,
      );
      return { value: uuid, comment: name };
    });
    put(
      objects,
      "PBXGroup",
      id(`group:${folder}`),
      { children, path: folder, sourceTree: '"<group>"' },
      folder,
    );
    objects.PBXGroup[project.mainGroup].children.push({
      value: id(`group:${folder}`),
      comment: folder,
    });
  }

  const products = {
    [WATCH_TARGET]: { name: `${WATCH_TARGET}.app`, type: "wrapper.application" },
    [COMPLICATION_TARGET]: {
      name: `${COMPLICATION_TARGET}.appex`,
      type: '"wrapper.app-extension"',
    },
  };
  const productsGroup = objects.PBXGroup[project.productRefGroup];
  for (const [target, product] of Object.entries(products)) {
    put(
      objects,
      "PBXFileReference",
      id(`product:${target}`),
      {
        explicitFileType: product.type,
        includeInIndex: 0,
        path: product.name,
        sourceTree: "BUILT_PRODUCTS_DIR",
      },
      product.name,
    );
    productsGroup.children.push({ value: id(`product:${target}`), comment: product.name });
  }

  const buildFile = (key, fileRef, name, phase, settings) => {
    const uuid = id(`buildfile:${key}`);
    put(
      objects,
      "PBXBuildFile",
      uuid,
      settings ? { fileRef, fileRef_comment: name, settings } : { fileRef, fileRef_comment: name },
      `${name} in ${phase}`,
    );
    return { value: uuid, comment: `${name} in ${phase}` };
  };

  const phase = (target, isa, files, extra = {}) => {
    const uuid = id(`phase:${target}:${isa}:${extra.name ?? ""}`);
    put(
      objects,
      isa,
      uuid,
      { buildActionMask: 2147483647, files, ...extra, runOnlyForDeploymentPostprocessing: 0 },
      extra.name ?? phaseName(isa),
    );
    return { value: uuid, comment: extra.name ?? phaseName(isa) };
  };

  const sourcesOf = (target, folders) =>
    folders.flatMap((folder) =>
      (opts.files[folder] ?? [])
        .filter((name) => name.endsWith(".swift"))
        .map((name) =>
          buildFile(`${target}:${folder}/${name}`, fileRefs[`${folder}/${name}`], name, "Sources"),
        ),
    );

  const dependency = (from, to) => {
    const proxy = id(`proxy:${from}->${to}`);
    put(
      objects,
      "PBXContainerItemProxy",
      proxy,
      {
        containerPortal: proj.getFirstProject().uuid,
        containerPortal_comment: "Project object",
        proxyType: 1,
        remoteGlobalIDString: id(`target:${to}`),
        remoteInfo: to,
      },
      "PBXContainerItemProxy",
    );
    const uuid = id(`dependency:${from}->${to}`);
    put(
      objects,
      "PBXTargetDependency",
      uuid,
      {
        target: id(`target:${to}`),
        target_comment: to,
        targetProxy: proxy,
        targetProxy_comment: "PBXContainerItemProxy",
      },
      "PBXTargetDependency",
    );
    return { value: uuid, comment: "PBXTargetDependency" };
  };

  const common = {
    CLANG_ENABLE_MODULES: "YES",
    CODE_SIGN_STYLE: "Automatic",
    CURRENT_PROJECT_VERSION: quote(opts.buildNumber),
    DEVELOPMENT_TEAM: opts.developmentTeam,
    ENABLE_PREVIEWS: "YES",
    GENERATE_INFOPLIST_FILE: "YES",
    MARKETING_VERSION: quote(opts.marketingVersion),
    PRODUCT_NAME: quote("$(TARGET_NAME)"),
    SDKROOT: "watchos",
    SKIP_INSTALL: "YES",
    SUPPORTED_PLATFORMS: quote("watchos watchsimulator"),
    SWIFT_EMIT_LOC_STRINGS: "YES",
    SWIFT_VERSION: "5.0",
    TARE_APP_GROUP: quote(opts.appGroup),
    TARGETED_DEVICE_FAMILY: "4",
    WATCHOS_DEPLOYMENT_TARGET: "10.0",
  };
  const perConfiguration = {
    Debug: {
      DEBUG_INFORMATION_FORMAT: "dwarf",
      SWIFT_ACTIVE_COMPILATION_CONDITIONS: quote("DEBUG $(inherited)"),
      SWIFT_OPTIMIZATION_LEVEL: quote("-Onone"),
    },
    Release: {
      DEBUG_INFORMATION_FORMAT: quote("dwarf-with-dsym"),
      SWIFT_COMPILATION_MODE: "wholemodule",
      SWIFT_OPTIMIZATION_LEVEL: quote("-O"),
    },
  };

  const configurationList = (target, settings) => {
    const configurations = ["Debug", "Release"].map((name) => {
      const uuid = id(`config:${target}:${name}`);
      put(
        objects,
        "XCBuildConfiguration",
        uuid,
        { buildSettings: { ...common, ...perConfiguration[name], ...settings }, name },
        name,
      );
      return { value: uuid, comment: name };
    });
    const uuid = id(`configlist:${target}`);
    put(
      objects,
      "XCConfigurationList",
      uuid,
      {
        buildConfigurations: configurations,
        defaultConfigurationIsVisible: 0,
        defaultConfigurationName: "Release",
      },
      `Build configuration list for PBXNativeTarget "${target}"`,
    );
    return uuid;
  };

  const nativeTarget = (name, productType, buildPhases, dependencies, settings) => {
    const uuid = id(`target:${name}`);
    put(
      objects,
      "PBXNativeTarget",
      uuid,
      {
        buildConfigurationList: configurationList(name, settings),
        buildConfigurationList_comment: `Build configuration list for PBXNativeTarget "${name}"`,
        buildPhases,
        buildRules: [],
        dependencies,
        name,
        productName: name,
        productReference: id(`product:${name}`),
        productReference_comment: products[name].name,
        productType: quote(productType),
      },
      name,
    );
    project.targets.push({ value: uuid, comment: name });
    project.attributes.TargetAttributes ??= {};
    project.attributes.TargetAttributes[uuid] = {
      CreatedOnToolsVersion: "16.0",
      DevelopmentTeam: opts.developmentTeam,
    };
  };

  // The complication: a WidgetKit extension inside the watch app.
  nativeTarget(
    COMPLICATION_TARGET,
    "com.apple.product-type.app-extension",
    [
      phase(
        COMPLICATION_TARGET,
        "PBXSourcesBuildPhase",
        sourcesOf(COMPLICATION_TARGET, [COMPLICATION_TARGET, SHARED_GROUP]),
      ),
      phase(COMPLICATION_TARGET, "PBXFrameworksBuildPhase", []),
      phase(COMPLICATION_TARGET, "PBXResourcesBuildPhase", []),
    ],
    [],
    {
      APPLICATION_EXTENSION_API_ONLY: "YES",
      CODE_SIGN_ENTITLEMENTS: `${COMPLICATION_TARGET}/${COMPLICATION_TARGET}.entitlements`,
      INFOPLIST_FILE: `${COMPLICATION_TARGET}/Info.plist`,
      INFOPLIST_KEY_CFBundleDisplayName: quote("Needs you"),
      LD_RUNPATH_SEARCH_PATHS: quote(
        "$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks",
      ),
      PRODUCT_BUNDLE_IDENTIFIER: quote(`${opts.bundleIdentifier}.complication`),
    },
  );

  // The watch app.
  const assets = `${WATCH_TARGET}/Assets.xcassets`;
  nativeTarget(
    WATCH_TARGET,
    "com.apple.product-type.application",
    [
      phase(
        WATCH_TARGET,
        "PBXSourcesBuildPhase",
        sourcesOf(WATCH_TARGET, [WATCH_TARGET, SHARED_GROUP]),
      ),
      phase(WATCH_TARGET, "PBXFrameworksBuildPhase", []),
      phase(
        WATCH_TARGET,
        "PBXResourcesBuildPhase",
        fileRefs[assets]
          ? [
              buildFile(
                `${WATCH_TARGET}:${assets}`,
                fileRefs[assets],
                "Assets.xcassets",
                "Resources",
              ),
            ]
          : [],
      ),
      phase(
        WATCH_TARGET,
        "PBXCopyFilesBuildPhase",
        [
          buildFile(
            `${WATCH_TARGET}:embed:${COMPLICATION_TARGET}`,
            id(`product:${COMPLICATION_TARGET}`),
            products[COMPLICATION_TARGET].name,
            "Embed Foundation Extensions",
            { ATTRIBUTES: ["RemoveHeadersOnCopy"] },
          ),
        ],
        { dstPath: '""', dstSubfolderSpec: 13, name: '"Embed Foundation Extensions"' },
      ),
    ],
    [dependency(WATCH_TARGET, COMPLICATION_TARGET)],
    {
      ASSETCATALOG_COMPILER_APPICON_NAME: "AppIcon",
      ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME: "AccentColor",
      CODE_SIGN_ENTITLEMENTS: `${WATCH_TARGET}/${WATCH_TARGET}.entitlements`,
      INFOPLIST_FILE: `${WATCH_TARGET}/Info.plist`,
      INFOPLIST_KEY_CFBundleDisplayName: quote(opts.displayName),
      INFOPLIST_KEY_UISupportedInterfaceOrientations: quote(
        "UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown",
      ),
      LD_RUNPATH_SEARCH_PATHS: quote("$(inherited) @executable_path/Frameworks"),
      PRODUCT_BUNDLE_IDENTIFIER: quote(opts.bundleIdentifier),
      TARE_COMPANION_BUNDLE_ID: quote(opts.companionBundleIdentifier),
    },
  );

  // Embed the watch app in the iPhone app, which then builds it first.
  const embed = phase(
    mainTarget.uuid,
    "PBXCopyFilesBuildPhase",
    [
      buildFile(
        `main:embed:${WATCH_TARGET}`,
        id(`product:${WATCH_TARGET}`),
        products[WATCH_TARGET].name,
        "Embed Watch Content",
        { ATTRIBUTES: ["RemoveHeadersOnCopy"] },
      ),
    ],
    {
      dstPath: quote("$(CONTENTS_FOLDER_PATH)/Watch"),
      dstSubfolderSpec: 16,
      name: '"Embed Watch Content"',
    },
  );
  const main = mainTarget.firstTarget;
  main.buildPhases.push(embed);
  main.dependencies ??= [];
  main.dependencies.push(dependency(main.name, WATCH_TARGET));
}

module.exports = {
  addWatchTargets,
  watchTargetId: (name) => id(`target:${name}`),
  WATCH_TARGET,
  COMPLICATION_TARGET,
  SHARED_GROUP,
};
