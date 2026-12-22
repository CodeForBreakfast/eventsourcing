import { Data, Effect, Schema, pipe } from 'effect';
import { Command, FileSystem } from '@effect/platform';

const DependencyRanges = Schema.optionalWith(
  Schema.Record({ key: Schema.String, value: Schema.String }),
  { default: () => ({}) }
);

const PackageManifest = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  private: Schema.optionalWith(Schema.Boolean, { default: () => false }),
  dependencies: DependencyRanges,
  peerDependencies: DependencyRanges,
  optionalDependencies: DependencyRanges,
});

type PackageManifest = typeof PackageManifest.Type;

export interface WorkspacePackage {
  readonly directory: string;
  readonly manifest: PackageManifest;
}

export class WorkspaceRangeInTarball extends Data.TaggedError('WorkspaceRangeInTarball')<{
  readonly packageName: string;
  readonly ranges: ReadonlyArray<string>;
}> {
  override get message() {
    return `${this.packageName} would be published with ranges npm cannot resolve: ${this.ranges.join(', ')}`;
  }
}

class PackFailed extends Data.TaggedError('PackFailed')<{
  readonly packageName: string;
}> {
  override get message() {
    return `npm pack failed for ${this.packageName}`;
  }
}

const decodeManifest = Schema.decodeUnknown(Schema.parseJson(PackageManifest));

export const tarballName = ({
  name,
  version,
}: {
  readonly name: string;
  readonly version: string;
}) => `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;

const readFile = (file: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.readFileString(file))
  );

const readWorkspacePackage = (directory: string) =>
  pipe(
    `${directory}/package.json`,
    readFile,
    Effect.andThen(decodeManifest),
    Effect.map((manifest): WorkspacePackage => ({ directory, manifest }))
  );

const hasManifest = (directory: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.exists(`${directory}/package.json`))
  );

export const readWorkspacePackages = (packagesDir: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.readDirectory(packagesDir)),
    Effect.map((entries) => entries.map((entry) => `${packagesDir}/${entry}`)),
    Effect.andThen(Effect.filter(hasManifest)),
    Effect.andThen(Effect.forEach(readWorkspacePackage))
  );

const withSiblingVersions = (workspace: ReadonlyArray<WorkspacePackage>) => {
  const versions = new Map(workspace.map(({ manifest }) => [manifest.name, manifest.version]));
  return (manifestJson: string) =>
    JSON.stringify(
      JSON.parse(manifestJson, (key, value) =>
        value === 'workspace:*' && versions.has(key) ? `^${versions.get(key)}` : value
      ),
      null,
      2
    );
};

const copyPackageFiles = (from: string) => (to: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.tap((fs) =>
      Effect.andThen(
        fs.readDirectory(from),
        Effect.forEach((entry) =>
          entry === 'node_modules' ? Effect.void : fs.copy(`${from}/${entry}`, `${to}/${entry}`)
        )
      )
    )
  );

const resolveSiblingRanges = (workspace: ReadonlyArray<WorkspacePackage>, manifestPath: string) =>
  pipe(
    manifestPath,
    readFile,
    Effect.map(withSiblingVersions(workspace)),
    Effect.andThen((manifestJson) =>
      Effect.andThen(FileSystem.FileSystem, (fs) => fs.writeFileString(manifestPath, manifestJson))
    )
  );

const stageForPublishing = (
  workspace: ReadonlyArray<WorkspacePackage>,
  { directory }: WorkspacePackage
) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.makeTempDirectoryScoped()),
    Effect.tap(copyPackageFiles(directory)),
    Effect.tap((staged) => resolveSiblingRanges(workspace, `${staged}/package.json`))
  );

const runNpmPack = (packageName: string, outputDir: string) => (staged: string) =>
  pipe(
    Command.make('npm', 'pack', staged, '--pack-destination', outputDir, '--loglevel=error'),
    Command.stderr('inherit'),
    Command.exitCode,
    Effect.filterOrFail(
      (exitCode) => exitCode === 0,
      () => new PackFailed({ packageName })
    )
  );

const workspaceRanges = ({
  dependencies,
  peerDependencies,
  optionalDependencies,
}: PackageManifest) =>
  [dependencies, peerDependencies, optionalDependencies]
    .flatMap(Object.entries<string>)
    .filter(([, range]) => range.startsWith('workspace:'))
    .map(([name, range]) => `${name}@${range}`);

const refuseWorkspaceRanges = (packageName: string, tarball: string) =>
  pipe(
    Command.make('tar', '-xzOf', tarball, 'package/package.json'),
    Command.string,
    Effect.andThen(decodeManifest),
    Effect.map(workspaceRanges),
    Effect.filterOrFail(
      (ranges) => ranges.length === 0,
      (ranges) => new WorkspaceRangeInTarball({ packageName, ranges })
    )
  );

const packPackage =
  (workspace: ReadonlyArray<WorkspacePackage>, outputDir: string) => (pkg: WorkspacePackage) =>
    pipe(
      stageForPublishing(workspace, pkg),
      Effect.andThen(runNpmPack(pkg.manifest.name, outputDir)),
      Effect.andThen(() =>
        refuseWorkspaceRanges(pkg.manifest.name, `${outputDir}/${tarballName(pkg.manifest)}`)
      ),
      Effect.scoped
    );

export const packPackages = (
  packages: ReadonlyArray<WorkspacePackage>,
  workspace: ReadonlyArray<WorkspacePackage>,
  outputDir: string
) => Effect.forEach(packages, packPackage(workspace, outputDir), { concurrency: 4, discard: true });
