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
    return `bun pm pack failed for ${this.packageName}`;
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

const readWorkspacePackage = (directory: string) =>
  pipe(
    FileSystem.FileSystem,
    Effect.andThen((fs) => fs.readFileString(`${directory}/package.json`)),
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

const runPack = ({ directory, manifest }: WorkspacePackage, outputDir: string) =>
  pipe(
    Command.make('bun', 'pm', 'pack', '--quiet', '--destination', outputDir),
    Command.workingDirectory(directory),
    Command.stderr('inherit'),
    Command.exitCode,
    Effect.filterOrFail(
      (exitCode) => exitCode === 0,
      () => new PackFailed({ packageName: manifest.name })
    )
  );

const workspaceRanges = ({
  dependencies,
  peerDependencies,
  optionalDependencies,
}: PackageManifest) =>
  [
    ...Object.entries(dependencies),
    ...Object.entries(peerDependencies),
    ...Object.entries(optionalDependencies),
  ]
    .filter(([, range]) => range.startsWith('workspace:'))
    .map(([name, range]) => `${name}@${range}`);

export const refuseWorkspaceRanges = (packageName: string, tarball: string) =>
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

const packPackage = (outputDir: string) => (pkg: WorkspacePackage) =>
  Effect.andThen(
    runPack(pkg, outputDir),
    refuseWorkspaceRanges(pkg.manifest.name, `${outputDir}/${tarballName(pkg.manifest)}`)
  );

export const packPackages = (packages: ReadonlyArray<WorkspacePackage>, outputDir: string) =>
  Effect.forEach(packages, packPackage(outputDir), { concurrency: 4, discard: true });
