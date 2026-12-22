#!/usr/bin/env bun

import { Effect, pipe } from 'effect';
import { FileSystem, Path, Terminal } from '@effect/platform';
import { BunContext, BunRuntime } from '@effect/platform-bun';
import { packPackages, readWorkspacePackages } from './package-tarballs';

const packPublicPackages = (packagesDir: string) => (outputDir: string) =>
  pipe(
    packagesDir,
    readWorkspacePackages,
    Effect.andThen((workspace) =>
      packPackages(
        workspace.filter(({ manifest }) => !manifest.private),
        workspace,
        outputDir
      )
    )
  );

const packagesDir = pipe(
  Path.Path,
  Effect.map((path) => path.resolve(import.meta.dir, '..', 'packages'))
);

const packIntoTemporaryDirectory = (directory: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.makeTempDirectoryScoped()),
    Effect.andThen(packPublicPackages(directory)),
    Effect.scoped
  );

const displaySuccess = pipe(
  Terminal.Terminal,
  Effect.andThen((terminal) =>
    terminal.display('✅ npm can resolve every range the packages would be published with\n')
  )
);

const validateTarballs = pipe(
  // eslint-disable-next-line effect/no-intermediate-effect-variables -- Script pattern: effect reused in main program logic
  packagesDir,
  Effect.andThen(packIntoTemporaryDirectory),
  Effect.andThen(() => displaySuccess)
);

BunRuntime.runMain(
  pipe(
    // eslint-disable-next-line effect/no-intermediate-effect-variables -- Script entry point pattern
    validateTarballs,
    Effect.provide(BunContext.layer)
  )
);
