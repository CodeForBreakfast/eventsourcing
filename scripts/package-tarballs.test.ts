import { assertEqual, describe, it } from '@codeforbreakfast/bun-test-effect';
import { Command, FileSystem } from '@effect/platform';
import { BunContext } from '@effect/platform-bun';
import { Effect, Schema, pipe } from 'effect';
import { packPackages, readWorkspacePackages, refuseWorkspaceRanges } from './package-tarballs';

const parseManifest = Schema.decodeUnknown(
  Schema.parseJson(Schema.Record({ key: Schema.String, value: Schema.Unknown }))
);

const writePackage = (root: string, directory: string, manifest: object) =>
  pipe(
    FileSystem.FileSystem,
    Effect.tap((fs) => fs.makeDirectory(`${root}/packages/${directory}`, { recursive: true })),
    Effect.andThen((fs) =>
      fs.writeFileString(`${root}/packages/${directory}/package.json`, JSON.stringify(manifest))
    )
  );

const writeWorkspaceRoot = (root: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) =>
      fs.writeFileString(
        `${root}/package.json`,
        JSON.stringify({ name: 'example', private: true, workspaces: ['packages/*'] })
      )
    )
  );

const createWorkspace = (dependent: object) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.makeTempDirectoryScoped()),
    Effect.tap(writeWorkspaceRoot),
    Effect.tap((root) => writePackage(root, 'store', { name: '@example/store', version: '1.4.0' })),
    Effect.tap((root) =>
      writePackage(root, 'dependent', {
        name: '@example/dependent',
        version: '0.2.0',
        ...dependent,
      })
    )
  );

const packWorkspace = (root: string) =>
  pipe(
    `${root}/packages`,
    readWorkspacePackages,
    Effect.andThen((packages) => packPackages(packages, root))
  );

const packedManifest = (root: string) =>
  pipe(
    Command.make('tar', '-xzOf', `${root}/example-dependent-0.2.0.tgz`, 'package/package.json'),
    Command.string,
    Effect.andThen(parseManifest)
  );

const carriesSiblingVersion = (field: string) => () =>
  pipe(
    { [field]: { '@example/store': 'workspace:^', effect: '^3.17.0' } },
    createWorkspace,
    Effect.tap(packWorkspace),
    Effect.andThen(packedManifest),
    Effect.map((manifest) => JSON.stringify(manifest[field])),
    Effect.andThen(assertEqual('{"@example/store":"^1.4.0","effect":"^3.17.0"}')),
    Effect.provide(BunContext.layer)
  );

const packWithNpm = (root: string) =>
  pipe(
    Command.make('npm', 'pack', '--silent', '--pack-destination', root),
    Command.workingDirectory(`${root}/packages/dependent`),
    Command.string
  );

const isRefusedWhenPackedByNpm = (field: string) => () =>
  pipe(
    { [field]: { '@example/store': 'workspace:^' } },
    createWorkspace,
    Effect.tap(packWithNpm),
    Effect.andThen((root) =>
      refuseWorkspaceRanges('@example/dependent', `${root}/example-dependent-0.2.0.tgz`)
    ),
    Effect.flip,
    Effect.map(({ message }) => message),
    Effect.andThen(
      assertEqual(
        '@example/dependent would be published with ranges npm cannot resolve: @example/store@workspace:^'
      )
    ),
    Effect.provide(BunContext.layer)
  );

describe('package tarballs', () => {
  it.scoped(
    'carry the version of a sibling in dependencies',
    carriesSiblingVersion('dependencies')
  );

  it.scoped(
    'carry the version of a sibling in peerDependencies',
    carriesSiblingVersion('peerDependencies')
  );

  it.scoped(
    'carry the version of a sibling in optionalDependencies',
    carriesSiblingVersion('optionalDependencies')
  );

  it.scoped(
    'are refused when a workspace range is left in dependencies',
    isRefusedWhenPackedByNpm('dependencies')
  );

  it.scoped(
    'are refused when a workspace range is left in peerDependencies',
    isRefusedWhenPackedByNpm('peerDependencies')
  );

  it.scoped(
    'are refused when a workspace range is left in optionalDependencies',
    isRefusedWhenPackedByNpm('optionalDependencies')
  );
});
