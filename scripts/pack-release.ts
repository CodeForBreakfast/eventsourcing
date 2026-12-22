#!/usr/bin/env bun

import { Data, Effect, Schema, pipe } from 'effect';
import { Command, FileSystem, Path } from '@effect/platform';
import { BunContext, BunRuntime } from '@effect/platform-bun';
import { packPackages, readWorkspacePackages, tarballName } from './package-tarballs';

class PublishPlanFailed extends Data.TaggedError('PublishPlanFailed') {}

const PublishPlan = Schema.parseJson(
  Schema.Struct({
    version: Schema.Literal(1),
    plan: Schema.Array(
      Schema.Array(
        Schema.Struct({ kind: Schema.String, name: Schema.String, version: Schema.String })
      )
    ),
  })
);

type PublishPlan = typeof PublishPlan.Type;

const decodePublishPlan = Schema.decodeUnknown(PublishPlan, { onExcessProperty: 'preserve' });

const withTarballs = ({ version, plan }: PublishPlan) => ({
  version,
  plan: plan.map((chunk) =>
    chunk.map((release) =>
      release.kind === 'publish' ? { ...release, tarball: { path: tarballName(release) } } : release
    )
  ),
});

const requestPublishPlan = (root: string, planPath: string) =>
  pipe(
    Command.make('bunx', 'changeset', 'publish-plan', '--output', planPath),
    Command.workingDirectory(root),
    Command.stdout('inherit'),
    Command.stderr('inherit'),
    Command.exitCode,
    Effect.filterOrFail(
      (exitCode) => exitCode === 0,
      () => new PublishPlanFailed()
    )
  );

const readPublishPlan = (planPath: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.readFileString(planPath)),
    Effect.andThen(decodePublishPlan)
  );

const writePublishPlan = (planPath: string) => (plan: PublishPlan) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) =>
      fs.writeFileString(planPath, JSON.stringify(withTarballs(plan), null, 2))
    )
  );

const packPlanned = (root: string, outputDir: string) => (plan: PublishPlan) => {
  const planned = new Set(
    plan.plan
      .flat()
      .filter(({ kind }) => kind === 'publish')
      .map(({ name }) => name)
  );
  return pipe(
    `${root}/packages`,
    readWorkspacePackages,
    Effect.andThen((workspace) =>
      packPackages(
        workspace.filter(({ manifest }) => planned.has(manifest.name)),
        workspace,
        outputDir
      )
    )
  );
};

const emptyDirectory = (directory: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.tap((fs) => fs.remove(directory, { recursive: true, force: true })),
    Effect.andThen((fs) => fs.makeDirectory(directory, { recursive: true }))
  );

const packReleaseIn = (root: string) => {
  const outputDir = `${root}/tmp/release`;
  const planPath = `${outputDir}/publish-plan.json`;
  return pipe(
    outputDir,
    emptyDirectory,
    Effect.andThen(() => requestPublishPlan(root, planPath)),
    Effect.andThen(() => readPublishPlan(planPath)),
    Effect.tap(packPlanned(root, outputDir)),
    Effect.andThen(writePublishPlan(planPath))
  );
};

const packRelease = pipe(
  Path.Path,
  Effect.map((path) => path.resolve(import.meta.dir, '..')),
  Effect.andThen(packReleaseIn)
);

BunRuntime.runMain(
  pipe(
    // eslint-disable-next-line effect/no-intermediate-effect-variables -- Script entry point pattern
    packRelease,
    Effect.provide(BunContext.layer)
  )
);
