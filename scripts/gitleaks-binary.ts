import { Config, Data, Effect, pipe } from 'effect';
import { Command, FileSystem, HttpClient, HttpClientResponse } from '@effect/platform';

export interface GitleaksRelease {
  readonly tag: string;
  readonly sha256: string;
}

export interface GitleaksOptions {
  readonly platform: string;
  readonly releases: Readonly<Record<string, GitleaksRelease>>;
  readonly cacheDirectory: string;
  readonly downloadRoot: string;
  readonly installedCommand: string;
}

class UnsupportedPlatform extends Data.TaggedError('UnsupportedPlatform')<{
  readonly platform: string;
}> {
  override get message() {
    return `No gitleaks release is pinned for ${this.platform}, so the staged files cannot be scanned for secrets`;
  }
}

class DownloadFailed extends Data.TaggedError('DownloadFailed')<{
  readonly url: string;
  readonly cause: unknown;
}> {
  override get message() {
    return `Could not download gitleaks from ${this.url}: ${this.cause}`;
  }
}

class ChecksumMismatch extends Data.TaggedError('ChecksumMismatch')<{
  readonly url: string;
}> {
  override get message() {
    return `${this.url} does not match its pinned checksum`;
  }
}

class ExtractFailed extends Data.TaggedError('ExtractFailed')<{
  readonly url: string;
}> {
  override get message() {
    return `Could not unpack ${this.url}`;
  }
}

const versionOf = ({ tag }: GitleaksRelease) => tag.replace(/^v/, '');

const isWindows = (platform: string) => platform.startsWith('win32');

const executableName = (platform: string) => (isWindows(platform) ? 'gitleaks.exe' : 'gitleaks');

// Git for Windows puts GNU tar first on PATH, and only the tar in System32 unpacks a zip.
const windowsTar = pipe(
  'SystemRoot',
  Config.string,
  Config.map((systemRoot) => `${systemRoot}\\System32\\tar.exe`)
);

const tarFor = (platform: string) => (isWindows(platform) ? windowsTar : Config.succeed('tar'));

const archiveUrl = ({ platform, downloadRoot }: GitleaksOptions, release: GitleaksRelease) => {
  const target = platform.replace('win32', 'windows').replace('-', '_');
  const extension = isWindows(platform) ? 'zip' : 'tar.gz';
  return `${downloadRoot}/${release.tag}/gitleaks_${versionOf(release)}_${target}.${extension}`;
};

const releaseFor = ({ platform, releases }: GitleaksOptions) =>
  pipe(
    releases[platform],
    Effect.fromNullable,
    Effect.mapError(() => new UnsupportedPlatform({ platform }))
  );

const download = (url: string) =>
  pipe(
    url,
    HttpClient.get,
    Effect.andThen(HttpClientResponse.filterStatusOk),
    Effect.andThen(({ arrayBuffer }) => arrayBuffer),
    Effect.map((body) => new Uint8Array(body)),
    Effect.timeout('2 minutes'),
    Effect.mapError((cause) => new DownloadFailed({ url, cause }))
  );

const sha256 = (content: Uint8Array) =>
  new Bun.CryptoHasher('sha256').update(content).digest('hex');

const downloadVerified = (url: string, release: GitleaksRelease) =>
  pipe(
    url,
    download,
    Effect.filterOrFail(
      (archive) => sha256(archive) === release.sha256,
      () => new ChecksumMismatch({ url })
    )
  );

const runTar = (platform: string, url: string, workspace: string) => (tar: string) =>
  pipe(
    Command.make(tar, '-xf', `${workspace}/archive`, '-C', workspace, executableName(platform)),
    Command.stderr('inherit'),
    Command.exitCode,
    Effect.filterOrFail(
      (exitCode) => exitCode === 0,
      () => new ExtractFailed({ url })
    )
  );

const unpack = (platform: string, url: string, workspace: string) =>
  pipe(platform, tarFor, Effect.andThen(runTar(platform, url, workspace)));

const install = (options: GitleaksOptions, release: GitleaksRelease, destination: string) => {
  const url = archiveUrl(options, release);
  return pipe(
    { archive: downloadVerified(url, release), fs: FileSystem.FileSystem },
    Effect.all,
    Effect.tap(({ fs }) => fs.makeDirectory(destination, { recursive: true })),
    Effect.bind('workspace', ({ fs }) => fs.makeTempDirectoryScoped({ directory: destination })),
    Effect.tap(({ fs, archive, workspace }) => fs.writeFile(`${workspace}/archive`, archive)),
    Effect.tap(({ workspace }) => unpack(options.platform, url, workspace)),
    Effect.andThen(({ fs, workspace }) => {
      const executable = executableName(options.platform);
      return fs.rename(`${workspace}/${executable}`, `${destination}/${executable}`);
    }),
    Effect.scoped
  );
};

const cachedOrDownloaded = (options: GitleaksOptions, release: GitleaksRelease) => {
  const destination = `${options.cacheDirectory}/${release.sha256}`;
  const binary = `${destination}/${executableName(options.platform)}`;
  return pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.exists(binary)),
    Effect.andThen((cached) => (cached ? Effect.void : install(options, release, destination))),
    Effect.as(binary)
  );
};

const isInstalledAt = (command: string, release: GitleaksRelease) =>
  pipe(
    Command.make(command, 'version'),
    Command.string,
    Effect.map((output) => output.trim() === versionOf(release)),
    Effect.orElseSucceed(() => false)
  );

export const findGitleaks = (options: GitleaksOptions) =>
  pipe(
    options,
    releaseFor,
    Effect.andThen((release) =>
      Effect.if(isInstalledAt(options.installedCommand, release), {
        onTrue: () => Effect.succeed(options.installedCommand),
        onFalse: () => cachedOrDownloaded(options, release),
      })
    )
  );
