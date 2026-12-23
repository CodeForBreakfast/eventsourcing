#!/usr/bin/env bun

import { homedir } from 'node:os';
import { Config, Data, Effect, Layer, pipe } from 'effect';
import { Command, FetchHttpClient } from '@effect/platform';
import { BunContext, BunRuntime } from '@effect/platform-bun';
import { findGitleaks } from './gitleaks-binary';

// Renovate updates each tag together with its checksum, so keep the two side by side.
const releases = {
  'darwin-arm64': {
    tag: 'v8.30.1',
    sha256: 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
  },
  'darwin-x64': {
    tag: 'v8.30.1',
    sha256: 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
  },
  'linux-arm64': {
    tag: 'v8.30.1',
    sha256: 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
  },
  'linux-x64': {
    tag: 'v8.30.1',
    sha256: '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
  },
  'win32-x64': {
    tag: 'v8.30.1',
    sha256: 'd29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e',
  },
};

class GitleaksFailed extends Data.TaggedError('GitleaksFailed')<{ readonly exitCode: number }> {
  override get message() {
    return `gitleaks exited with code ${this.exitCode}`;
  }
}

const runGitleaks = (binary: string) =>
  pipe(
    Command.make(binary, ...Bun.argv.slice(2)),
    Command.stdout('inherit'),
    Command.stderr('inherit'),
    Command.exitCode,
    Effect.filterOrFail(
      (exitCode) => exitCode === 0,
      (exitCode) => new GitleaksFailed({ exitCode })
    )
  );

const findPinnedGitleaks = (userCache: string) =>
  findGitleaks({
    platform: `${process.platform}-${process.arch}`,
    releases,
    cacheDirectory: `${userCache}/eventsourcing-gitleaks`,
    downloadRoot: 'https://github.com/gitleaks/gitleaks/releases/download',
    installedCommand: 'gitleaks',
  });

BunRuntime.runMain(
  pipe(
    'XDG_CACHE_HOME',
    Config.nonEmptyString,
    Config.withDefault(`${homedir()}/.cache`),
    Effect.andThen(findPinnedGitleaks),
    Effect.andThen(runGitleaks),
    Effect.provide(Layer.merge(BunContext.layer, FetchHttpClient.layer))
  )
);
