import { assertEqual, describe, it } from '@codeforbreakfast/bun-test-effect';
import { Command, FetchHttpClient, FileSystem } from '@effect/platform';
import { BunContext } from '@effect/platform-bun';
import { Effect, Layer, pipe } from 'effect';
import { findGitleaks, type GitleaksOptions } from './gitleaks-binary';

const TestLayer = Layer.merge(BunContext.layer, FetchHttpClient.layer);

const printsVersion = (version: string) => `#!/bin/sh\necho ${version}\n`;

const writeExecutable = (path: string, version: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.tap((fs) => fs.writeFileString(path, printsVersion(version))),
    Effect.andThen((fs) => fs.chmod(path, 0o755))
  );

const createArchive = (directory: string) =>
  pipe(
    writeExecutable(`${directory}/gitleaks`, '1.2.3'),
    Effect.andThen(
      Command.exitCode(
        Command.make('tar', '-czf', `${directory}/archive.tar.gz`, '-C', directory, 'gitleaks')
      )
    ),
    Effect.andThen(FileSystem.FileSystem),
    Effect.andThen((fs) => fs.readFile(`${directory}/archive.tar.gz`))
  );

const serveArchive = (archive: Uint8Array) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const requests = new Set<string>();
      const counts = { requests: 0 };
      const server = Bun.serve({
        port: 0,
        fetch: (request) => {
          requests.add(new URL(request.url).pathname);
          counts.requests += 1;
          return new Response(archive);
        },
      });
      return { url: `http://localhost:${server.port}`, requests, counts, server };
    }),
    ({ server }) => Effect.promise(() => server.stop(true))
  );

const setUp = pipe(
  FileSystem.FileSystem,
  Effect.andThen((fs) => fs.makeTempDirectoryScoped()),
  Effect.bindTo('directory'),
  Effect.bind('archive', ({ directory }) => createArchive(directory)),
  Effect.bind('server', ({ archive }) => serveArchive(archive)),
  Effect.map(({ directory, archive, server }) => ({
    directory,
    requests: server.requests,
    counts: server.counts,
    options: {
      platform: 'linux-x64',
      releases: {
        'linux-x64': {
          tag: 'v1.2.3',
          sha256: new Bun.CryptoHasher('sha256').update(archive).digest('hex'),
        },
      },
      cacheDirectory: `${directory}/cache`,
      downloadRoot: server.url,
      installedCommand: `${directory}/not-installed`,
    },
  }))
);

const runVersion = (binary: string) => pipe(Command.make(binary, 'version'), Command.string);

const findsVersion = (options: GitleaksOptions, version: string) =>
  pipe(
    options,
    findGitleaks,
    Effect.andThen(runVersion),
    Effect.andThen(assertEqual(`${version}\n`))
  );

const failsSaying = (options: GitleaksOptions, expected: string) =>
  pipe(
    options,
    findGitleaks,
    Effect.flip,
    Effect.map(({ message }) => message.includes(expected)),
    Effect.andThen(assertEqual(true))
  );

const isAbsent = (path: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.exists(path)),
    Effect.andThen(assertEqual(false))
  );

const unusableChecksum = { 'linux-x64': { tag: 'v1.2.3', sha256: '0'.repeat(64) } };

describe('finding gitleaks', () => {
  it.scoped('downloads the pinned release', () =>
    pipe(
      setUp,
      Effect.tap(({ options }) => findsVersion(options, '1.2.3')),
      Effect.map(({ requests }) => [...requests].join()),
      Effect.andThen(assertEqual('/v1.2.3/gitleaks_1.2.3_linux_x64.tar.gz')),
      Effect.provide(TestLayer)
    )
  );

  it.scoped('downloads a release only once', () =>
    pipe(
      setUp,
      Effect.tap(({ options }) => findGitleaks(options)),
      Effect.tap(({ options }) => findsVersion(options, '1.2.3')),
      Effect.map(({ counts }) => counts.requests),
      Effect.andThen(assertEqual(1)),
      Effect.provide(TestLayer)
    )
  );

  it.scoped('refuses a download whose checksum differs, and keeps nothing', () =>
    pipe(
      setUp,
      Effect.tap(({ options }) =>
        failsSaying(
          { ...options, releases: unusableChecksum },
          'does not match its pinned checksum'
        )
      ),
      Effect.andThen(({ directory }) => isAbsent(`${directory}/cache`)),
      Effect.provide(TestLayer)
    )
  );

  it.scoped('fails when the release cannot be downloaded', () =>
    pipe(
      setUp,
      Effect.map(({ options }) => ({ ...options, downloadRoot: 'http://localhost:1' })),
      Effect.andThen((options) => failsSaying(options, 'Could not download gitleaks')),
      Effect.provide(TestLayer)
    )
  );

  it.scoped('names a platform that has no pinned release', () =>
    pipe(
      setUp,
      Effect.map(({ options }) => ({ ...options, platform: 'sunos-x64' })),
      Effect.andThen((options) => failsSaying(options, 'sunos-x64')),
      Effect.provide(TestLayer)
    )
  );

  it.scoped('uses an installed gitleaks of the pinned version', () =>
    pipe(
      setUp,
      Effect.tap(({ directory }) => writeExecutable(`${directory}/installed`, '1.2.3')),
      Effect.tap(({ directory, options }) =>
        findGitleaks({ ...options, installedCommand: `${directory}/installed` })
      ),
      Effect.map(({ counts }) => counts.requests),
      Effect.andThen(assertEqual(0)),
      Effect.provide(TestLayer)
    )
  );

  it.scoped('passes over an installed gitleaks of another version', () =>
    pipe(
      setUp,
      Effect.tap(({ directory }) => writeExecutable(`${directory}/installed`, '1.2.4')),
      Effect.map(({ directory, options }) => ({
        ...options,
        installedCommand: `${directory}/installed`,
      })),
      Effect.andThen((options) => findsVersion(options, '1.2.3')),
      Effect.provide(TestLayer)
    )
  );
});
