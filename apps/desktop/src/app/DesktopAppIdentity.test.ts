import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";

import type * as Electron from "electron";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopAppIdentity from "./DesktopAppIdentity.ts";
import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

const defaultEnvironmentInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "1.2.3",
  appPath: "/Applications/T3 Code.app/Contents/Resources/app.asar",
  isPackaged: true,
  resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

type TestEnvironmentInput = Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> & {
  readonly env?: Record<string, string | undefined>;
};

interface ElectronAppCalls {
  readonly setAboutPanelOptions: Array<Electron.AboutPanelOptionsOptions>;
  readonly setDockIcon: string[];
  readonly setName: string[];
}

const layerElectronApp = (calls: ElectronAppCalls) =>
  Layer.succeed(ElectronApp.ElectronApp, {
    metadata: Effect.die("unexpected metadata read"),
    systemLocale: Effect.succeed("en-US"),
    preferredSystemLanguages: Effect.succeed(["en-US"]),
    whenReady: Effect.void,
    requestSingleInstanceLock: () => Effect.succeed(true),
    quit: Effect.void,
    exit: () => Effect.void,
    relaunch: () => Effect.void,
    setPath: () => Effect.void,
    setName: (name) =>
      Effect.sync(() => {
        calls.setName.push(name);
      }),
    setAboutPanelOptions: (options) =>
      Effect.sync(() => {
        calls.setAboutPanelOptions.push(options);
      }),
    setAppUserModelId: () => Effect.void,
    getAppMetrics: Effect.succeed([]),
    setDockIcon: (iconPath) =>
      Effect.sync(() => {
        calls.setDockIcon.push(iconPath);
      }),
    appendCommandLineSwitch: () => Effect.void,
    onBeforeQuitForUpdate: () => Effect.void,
    removeCommandLineSwitch: () => Effect.void,
    on: () => Effect.void,
  } satisfies ElectronApp.ElectronApp["Service"]);

const layerAssets = (png: Option.Option<string>, personalDockIcon?: string) =>
  Layer.succeed(DesktopAssets.DesktopAssets, {
    ...(personalDockIcon ? { personalDockIcon } : {}),
    iconPaths: Effect.succeed({
      ico: Option.none(),
      icns: Option.none(),
      png,
    }),
    resolveResourcePath: () => Effect.succeedNone,
  } satisfies DesktopAssets.DesktopAssets["Service"]);

const layerEnvironment = (overrides: TestEnvironmentInput = {}) => {
  const { env, ...environmentOverrides } = overrides;
  return DesktopEnvironment.layer({
    ...defaultEnvironmentInput,
    ...environmentOverrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodePath.layerPosix,
        DesktopConfig.layerTest({
          ...env,
        }),
      ),
    ),
  );
};

const withIdentity = <A, E, R>(
  effect: Effect.Effect<
    A,
    E,
    | R
    | DesktopAppIdentity.DesktopAppIdentity
    | DesktopEnvironment.DesktopEnvironment
    | FileSystem.FileSystem
  >,
  input: {
    readonly calls?: ElectronAppCalls;
    readonly environment?: TestEnvironmentInput;
    readonly legacyPathExists?: boolean;
    readonly legacyPathProbeError?: PlatformError.PlatformError;
    readonly packageJson?: string;
    readonly personalDockIcon?: string;
    readonly pngIconPath?: Option.Option<string>;
  } = {},
) => {
  const calls: ElectronAppCalls = input.calls ?? {
    setAboutPanelOptions: [],
    setDockIcon: [],
    setName: [],
  };

  return effect.pipe(
    Effect.provide(
      DesktopAppIdentity.layer.pipe(
        Layer.provide(NodePath.layerPosix),
        Layer.provideMerge(
          FileSystem.layerNoop({
            exists: (path) =>
              input.legacyPathProbeError
                ? Effect.fail(input.legacyPathProbeError)
                : Effect.succeed(
                    input.legacyPathExists === true && /T3 Code \((Alpha|Dev)\)/.test(path),
                  ),
            readFileString: () =>
              Effect.succeed(input.packageJson ?? '{"t3codeCommitHash":"abcdef1234567890"}'),
          }),
        ),
        Layer.provideMerge(layerAssets(input.pngIconPath ?? Option.none(), input.personalDockIcon)),
        Layer.provideMerge(layerElectronApp(calls)),
        Layer.provideMerge(layerEnvironment(input.environment)),
      ),
    ),
  );
};

describe("DesktopAppIdentity", () => {
  it.effect("uses local personal artwork only on the matching platform", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const homeDirectory = yield* fs.makeTempDirectoryScoped();
      const assets = (platform: NodeJS.Platform) =>
        DesktopAssets.make.pipe(Effect.provide(layerEnvironment({ homeDirectory, platform })));
      const { path } = yield* DesktopEnvironment.DesktopEnvironment.pipe(
        Effect.provide(layerEnvironment({ homeDirectory })),
      );
      const folder = path.join(homeDirectory, ".t3-fork");
      yield* fs.makeDirectory(folder);
      const ico = path.join(folder, "custom-icon.ico");
      const png = path.join(folder, "custom-icon.png");
      yield* fs.writeFileString(ico, "");
      assert.isTrue(Option.isNone((yield* (yield* assets("win32")).iconPaths).ico));
      assert.isUndefined((yield* assets("darwin")).personalDockIcon);
      yield* fs.writeFileString(ico, "personal ico");
      yield* fs.writeFileString(png, "personal png");
      const windows = yield* assets("win32");
      assert.deepEqual((yield* windows.iconPaths).ico, Option.some(ico));
      assert.isUndefined(windows.personalDockIcon);
      assert.equal(windows.personalSplashIcon, png);
      const mac = yield* assets("darwin");
      assert.equal(mac.personalDockIcon, png);
      assert.equal(mac.personalSplashIcon, png);
      const linux = yield* assets("linux");
      assert.isUndefined(linux.personalDockIcon);
      assert.isUndefined(linux.personalSplashIcon);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect.each([
    { isPackaged: true, personalDockIcon: "/personal.png", expected: ["/personal.png"] },
    { isPackaged: true, personalDockIcon: "", expected: [] },
    { isPackaged: false, personalDockIcon: "", expected: ["/development.png"] },
  ])(
    "selects the Dock image for packaged=$isPackaged, personal=$personalDockIcon",
    ({ isPackaged, personalDockIcon, expected }) => {
      const calls: ElectronAppCalls = { setAboutPanelOptions: [], setDockIcon: [], setName: [] };
      return withIdentity(
        Effect.gen(function* () {
          const identity = yield* DesktopAppIdentity.DesktopAppIdentity;
          yield* identity.configure;
          assert.deepEqual(calls.setDockIcon, expected);
        }),
        {
          calls,
          environment: { isPackaged },
          personalDockIcon,
          pngIconPath: Option.some("/development.png"),
        },
      );
    },
  );

  it.effect("isolates the personal Mac profile from official profiles", () =>
    withIdentity(
      Effect.gen(function* () {
        const identity = yield* DesktopAppIdentity.DesktopAppIdentity;
        const userDataPath = yield* identity.resolveUserDataPath;

        assert.equal(userDataPath, "/Users/alice/Library/Application Support/yo-workbench");
      }),
      { legacyPathExists: true },
    ),
  );

  it.effect.each([{ stage: "Beta", environment: {} }])(
    "uses a valid native User-Agent product name for $stage",
    ({ stage, environment }) => {
      const calls: ElectronAppCalls = {
        setAboutPanelOptions: [],
        setDockIcon: [],
        setName: [],
      };

      return withIdentity(
        Effect.gen(function* () {
          const identity = yield* DesktopAppIdentity.DesktopAppIdentity;
          yield* identity.configure;

          const runtimeName = calls.setName[0];
          assert.isDefined(runtimeName);
          assert.equal(runtimeName, `Yo Workbench ${stage}`);
          assert.match(runtimeName.replaceAll(" ", ""), /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/);
          assert.equal(calls.setAboutPanelOptions[0]?.applicationName, `Yo Workbench (${stage})`);
        }),
        { calls, environment },
      );
    },
  );
});
