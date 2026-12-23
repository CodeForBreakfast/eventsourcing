#!/usr/bin/env bun

/**
 * Validates that changesets exist when needed and include all necessary packages.
 * This runs in PR checks to prevent:
 * 1. Merging changes without changesets (would cause npm publish failures)
 * 2. Merging changesets that miss dependent packages
 *
 * Private packages (marked with "private": true) are excluded from validation
 * since they are never published to npm.
 */

import { Effect, pipe, Array as EffectArray, Option, Match } from 'effect';
import { FileSystem, Path, Terminal, Command } from '@effect/platform';
import { BunContext, BunRuntime } from '@effect/platform-bun';

type PackageInternal = {
  readonly name: string;
  readonly version: string;
  readonly path: string;
  readonly private?: boolean;
};

type ChangesetInfoInternal = {
  readonly filename: string;
  readonly packages: ReadonlyArray<string>;
  readonly type: 'major' | 'minor' | 'patch';
};

type MissingDependentError = {
  readonly changed: string;
  readonly missing: readonly string[];
};

const resolveDirFromUrl = (path: Path.Path) =>
  pipe(
    () => new URL(import.meta.url).pathname,
    Effect.sync,
    Effect.map(path.dirname),
    Effect.map((scriptsDir) => path.resolve(scriptsDir, '..'))
  );

const getRootDir = pipe(Path.Path, Effect.flatMap(resolveDirFromUrl));

const parsePackageJsonContent = (packagePath: string) => (content: string) => {
  const pkg = JSON.parse(content);
  return Option.some<PackageInternal>({
    name: pkg.name,
    version: pkg.version,
    path: packagePath,
    private: pkg.private,
  });
};

const readPackageJson = (fs: FileSystem.FileSystem, packagePath: string) =>
  pipe(packagePath, fs.readFileString, Effect.map(parsePackageJsonContent(packagePath)));

const checkAndReadPackage = (fs: FileSystem.FileSystem, packagePath: string) => (exists: boolean) =>
  pipe(
    exists,
    Match.value,
    Match.when(true, () => readPackageJson(fs, packagePath)),
    Match.when(false, () => Effect.succeedNone),
    Match.exhaustive
  );

const readPackageIfExists = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  packagesDir: string,
  dir: string
) => {
  const packagePath = path.join(packagesDir, dir, 'package.json');
  return pipe(packagePath, fs.exists, Effect.flatMap(checkAndReadPackage(fs, packagePath)));
};

const readPackage =
  (fs: FileSystem.FileSystem, path: Path.Path, packagesDir: string) => (dir: string) =>
    readPackageIfExists(fs, path, packagesDir, dir);

const readAllPackageDirectories =
  (fs: FileSystem.FileSystem, path: Path.Path, packagesDir: string) => (dirs: readonly string[]) =>
    pipe(
      dirs,
      EffectArray.map(readPackage(fs, path, packagesDir)),
      Effect.all,
      Effect.map(EffectArray.getSomes)
    );

const readDirectoryPackages = (fs: FileSystem.FileSystem, path: Path.Path, packagesDir: string) =>
  pipe(
    packagesDir,
    fs.readDirectory,
    Effect.flatMap(readAllPackageDirectories(fs, path, packagesDir))
  );

const readPackagesWhenExists =
  (fs: FileSystem.FileSystem, path: Path.Path, packagesDir: string) => (exists: boolean) =>
    Effect.if(exists, {
      onTrue: () => readDirectoryPackages(fs, path, packagesDir),
      onFalse: () => Effect.succeed([]),
    });

const readPackagesDir = (
  directoryName: string,
  [fs, path, rootDir]: readonly [FileSystem.FileSystem, Path.Path, string]
) => {
  const packagesDir = path.join(rootDir, directoryName);
  return pipe(
    packagesDir,
    fs.exists,
    Effect.flatMap(readPackagesWhenExists(fs, path, packagesDir))
  );
};

const combinePackageArrays = ([packages, examples]: readonly [
  readonly PackageInternal[],
  readonly PackageInternal[],
]): readonly PackageInternal[] => [...packages, ...examples];

const readAllWorkspacePackages = (deps: readonly [FileSystem.FileSystem, Path.Path, string]) =>
  pipe(
    [readPackagesDir('packages', deps), readPackagesDir('examples', deps)] as const,
    Effect.all,
    Effect.map(combinePackageArrays)
  );

const getAllPackages = pipe(
  [FileSystem.FileSystem, Path.Path, getRootDir] as const,
  Effect.all,
  Effect.flatMap(readAllWorkspacePackages)
);

const parseFrontmatter = (content: string): string => {
  const lines = content.split('\n');

  type FrontmatterState = {
    readonly inFrontmatter: boolean;
    readonly frontmatterContent: string;
    readonly done: boolean;
  };

  const result = lines.reduce<FrontmatterState>(
    (state, line) =>
      state.done
        ? state
        : line === '---'
          ? state.inFrontmatter
            ? { ...state, done: true }
            : { ...state, inFrontmatter: true }
          : state.inFrontmatter
            ? {
                ...state,
                frontmatterContent: state.frontmatterContent + line + '\n',
              }
            : state,
    { inFrontmatter: false, frontmatterContent: '', done: false }
  );

  return result.frontmatterContent;
};

const parsePackagesFromFrontmatter = (
  frontmatterContent: string
): { readonly packages: readonly string[]; readonly changeType: 'major' | 'minor' | 'patch' } => {
  const packageRegex = /['"]([^'"]+)['"]\s*:\s*(major|minor|patch)/g;
  const matches = Array.from(frontmatterContent.matchAll(packageRegex));

  type ParseResult = {
    readonly packages: readonly string[];
    readonly changeType: 'major' | 'minor' | 'patch';
  };

  return matches.reduce<ParseResult>(
    (acc, match) =>
      !match[1]
        ? acc
        : (() => {
            const type = match[2] as 'major' | 'minor' | 'patch';
            const newChangeType =
              type === 'major'
                ? 'major'
                : type === 'minor' && acc.changeType !== 'major'
                  ? 'minor'
                  : acc.changeType;

            return {
              packages: [...acc.packages, match[1]],
              changeType: newChangeType,
            };
          })(),
    { packages: [], changeType: 'patch' }
  );
};

const parseChangesetContent = (file: string) => (content: string) => {
  const frontmatterContent = parseFrontmatter(content);
  const { packages, changeType } = parsePackagesFromFrontmatter(frontmatterContent);
  // eslint-disable-next-line effect/prefer-match-over-ternary -- Simple value transformation, not pattern matching
  return packages.length === 0
    ? Option.none<ChangesetInfoInternal>()
    : Option.some<ChangesetInfoInternal>({
        filename: file,
        packages,
        type: changeType,
      });
};

const parseChangesetFile =
  (fs: FileSystem.FileSystem, path: Path.Path, changesetsDir: string) => (file: string) =>
    pipe(
      path.join(changesetsDir, file),
      fs.readFileString,
      Effect.map(parseChangesetContent(file))
    );

const isChangesetFile = (file: string) =>
  file !== 'README.md' && file !== 'config.json' && file.endsWith('.md');

const parseChangesetFiles =
  (fs: FileSystem.FileSystem, path: Path.Path, changesetsDir: string) =>
  (files: readonly string[]) =>
    pipe(
      files,
      EffectArray.filter(isChangesetFile),
      EffectArray.map(parseChangesetFile(fs, path, changesetsDir)),
      Effect.all,
      Effect.map(EffectArray.getSomes)
    );

const readChangesetDirectory = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  changesetsDir: string
) =>
  pipe(
    changesetsDir,
    fs.readDirectory,
    Effect.flatMap(parseChangesetFiles(fs, path, changesetsDir))
  );

const checkAndReadChangesets =
  (fs: FileSystem.FileSystem, path: Path.Path, changesetsDir: string) => (exists: boolean) =>
    pipe(
      exists,
      Match.value,
      Match.when(true, () => readChangesetDirectory(fs, path, changesetsDir)),
      Match.when(false, () => Effect.succeed([])),
      Match.exhaustive
    );

const readChangesetsFromDirectory = ([fs, path, rootDir]: readonly [
  FileSystem.FileSystem,
  Path.Path,
  string,
]) => {
  const changesetsDir = path.join(rootDir, '.changeset');
  return pipe(
    changesetsDir,
    fs.exists,
    Effect.flatMap(checkAndReadChangesets(fs, path, changesetsDir))
  );
};

const getChangesets = pipe(
  [FileSystem.FileSystem, Path.Path, getRootDir] as const,
  Effect.all,
  Effect.flatMap(readChangesetsFromDirectory)
);

// Wrapper provides type safety for JSON.parse (returns any)
// eslint-disable-next-line effect/no-eta-expansion -- JSON.parse is external and cannot be inlined
const parsePackageDependencyOutput = (
  output: string
): Readonly<Record<string, readonly string[]>> => JSON.parse(output);

const handleDependencyCheckFailure = (terminal: Terminal.Terminal) => () =>
  pipe(
    terminal,
    (t) => t.display('❌ Failed to get package dependency information\n'),
    Effect.andThen(Effect.fail('Failed to get package dependency information'))
  );

const runDependencyCheck = (terminal: Terminal.Terminal) =>
  pipe(
    Command.make('bun', 'scripts/check-package-dependencies.ts'),
    Command.string,
    Effect.withSpan('check-package-dependencies'),
    Effect.map(parsePackageDependencyOutput),
    Effect.catchAll(handleDependencyCheckFailure(terminal))
  );

const getPackageDependencyMap = pipe(Terminal.Terminal, Effect.flatMap(runDependencyCheck));

const getBaseBranch = (): string => {
  const envVar = 'GITHUB_BASE_REF';
  const proc: Readonly<Record<string, unknown>> = globalThis as never;
  const env = (proc['process'] as Record<string, Record<string, string>> | undefined)?.['env'];
  return (env?.[envVar] as string | undefined) ?? 'origin/main';
};

const parseGitDiffOutput = (output: string): readonly string[] =>
  output.split('\n').filter((file) => file.length > 0);

const handleGitDiffFailure = (terminal: Terminal.Terminal) => () =>
  pipe(
    terminal,
    (t) => t.display('⚠️  Could not determine changed files, assuming this is not a PR\n'),
    Effect.as([] as readonly string[])
  );

const runGitDiff = (terminal: Terminal.Terminal) => {
  const baseBranch = getBaseBranch();
  return pipe(
    Command.make('git', 'diff', '--name-only', `${baseBranch}...HEAD`),
    Command.string,
    Effect.map(parseGitDiffOutput),
    Effect.catchAll(handleGitDiffFailure(terminal))
  );
};

const getChangedFiles = pipe(Terminal.Terminal, Effect.flatMap(runGitDiff));

const getPrivatePackagePaths = (
  packages: readonly PackageInternal[],
  rootDir: string
): readonly string[] => {
  return packages
    .filter((pkg) => pkg.private === true)
    .map((pkg) => {
      const packageDir = pkg.path.replace(rootDir + '/', '').replace('/package.json', '');
      return packageDir;
    });
};

const filterOutPrivatePackageFiles = (
  changedFiles: readonly string[],
  privatePackagePaths: readonly string[]
): readonly string[] => {
  return changedFiles.filter(
    (file) => !privatePackagePaths.some((privatePath) => file.startsWith(`${privatePath}/`))
  );
};

const parseJsonSafely = (content: string): unknown => {
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
};

const extractDependencies = (pkg: unknown, key: string): Readonly<Record<string, string>> => {
  const record = pkg as Record<string, unknown> | null;
  const deps = record?.[key];
  return (deps as Record<string, string> | undefined) || {};
};

const compareDependencyChanges = (
  beforeContent: unknown,
  afterContent: unknown
): {
  readonly onlyDevDepsChanged: boolean;
  readonly onlyDepsChanged: boolean;
  readonly hasChanges: boolean;
} => {
  const before = beforeContent as Record<string, unknown>;
  const after = afterContent as Record<string, unknown>;

  const beforeDevDeps = extractDependencies(before, 'devDependencies');
  const afterDevDeps = extractDependencies(after, 'devDependencies');
  const beforeDeps = extractDependencies(before, 'dependencies');
  const afterDeps = extractDependencies(after, 'dependencies');

  const devDepsChanged = JSON.stringify(beforeDevDeps) !== JSON.stringify(afterDevDeps);
  const depsChanged = JSON.stringify(beforeDeps) !== JSON.stringify(afterDeps);

  const otherFieldsChanged = Object.keys({ ...before, ...after }).some(
    (key) =>
      key !== 'devDependencies' &&
      key !== 'dependencies' &&
      JSON.stringify(before[key]) !== JSON.stringify(after[key])
  );

  return {
    onlyDevDepsChanged: devDepsChanged && !depsChanged && !otherFieldsChanged,
    onlyDepsChanged: depsChanged && !devDepsChanged && !otherFieldsChanged,
    hasChanges: devDepsChanged || depsChanged || otherFieldsChanged,
  };
};

const processAfterContent = (beforeContent: unknown) => (afterContent: unknown) =>
  Effect.if(!beforeContent || !afterContent, {
    onTrue: () =>
      Effect.succeed({ onlyDevDepsChanged: false, onlyDepsChanged: false, hasChanges: true }),
    onFalse: () => Effect.succeed(compareDependencyChanges(beforeContent, afterContent)),
  });

const fetchAfterPackageJson = (beforeContent: unknown, filePath: string) =>
  pipe(
    Command.make('git', 'show', `HEAD:${filePath}`),
    Command.string,
    Effect.map(parseJsonSafely),
    Effect.catchAll(() => Effect.succeed(null)),
    Effect.flatMap(processAfterContent(beforeContent))
  );

const getPackageJsonDiff = (filePath: string, baseBranch: string) =>
  pipe(
    Command.make('git', 'show', `${baseBranch}:${filePath}`),
    Command.string,
    Effect.map(parseJsonSafely),
    Effect.catchAll(() => Effect.succeed(null)),
    Effect.flatMap((beforeContent) => fetchAfterPackageJson(beforeContent, filePath))
  );

const isDependencyOnlyPackageJsonChange = (file: string, baseBranch: string) =>
  pipe(
    file.endsWith('/package.json') && file.startsWith('packages/')
      ? getPackageJsonDiff(file, baseBranch)
      : Effect.succeed({ onlyDevDepsChanged: false, onlyDepsChanged: false, hasChanges: false }),
    Effect.map((result) => result.onlyDevDepsChanged || result.onlyDepsChanged)
  );

const createFileWithDependencyOnlyFlag = (file: string, baseBranch: string) =>
  pipe(
    isDependencyOnlyPackageJsonChange(file, baseBranch),
    Effect.map((isDependencyOnly) => ({ file, isDependencyOnly }))
  );

const filterDependencyOnlyPackageJsonFiles = (files: readonly string[], baseBranch: string) =>
  pipe(
    files,
    EffectArray.map((file) => createFileWithDependencyOnlyFlag(file, baseBranch)),
    Effect.all,
    Effect.map((results) => results.filter((r) => !r.isDependencyOnly).map((r) => r.file))
  );

const isNeverPublished = (file: string) =>
  file.startsWith('bun.lock') || file.endsWith('/.env.test');

const hasCodeChanges = (
  changedFiles: readonly string[],
  packages: readonly PackageInternal[],
  rootDir: string
) => {
  const privatePackagePaths = getPrivatePackagePaths(packages, rootDir);
  const publishableFiles = filterOutPrivatePackageFiles(changedFiles, privatePackagePaths);
  const baseBranch = getBaseBranch();

  const codePatterns: readonly RegExp[] = [/^packages\//];

  return pipe(
    filterDependencyOnlyPackageJsonFiles(publishableFiles, baseBranch),
    Effect.map((filteredFiles) =>
      filteredFiles.some((file) =>
        isNeverPublished(file) ? false : codePatterns.some((pattern) => pattern.test(file))
      )
    )
  );
};

const areAllChangesDependencyOnly = (
  changedFiles: readonly string[],
  packages: readonly PackageInternal[],
  rootDir: string
) => {
  const privatePackagePaths = getPrivatePackagePaths(packages, rootDir);
  const publishableFiles = filterOutPrivatePackageFiles(changedFiles, privatePackagePaths);
  const baseBranch = getBaseBranch();

  return pipe(
    filterDependencyOnlyPackageJsonFiles(publishableFiles, baseBranch),
    Effect.map((filteredFiles) => filteredFiles.length === 0 && publishableFiles.length > 0)
  );
};

const toStringOutput = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : value instanceof Uint8Array
      ? new TextDecoder().decode(value)
      : '';

const extractUnpublishablePackages = (error: unknown): readonly string[] => {
  const errorWithOutput = error as { readonly stdout?: unknown; readonly stderr?: unknown };
  const stdout = toStringOutput(errorWithOutput.stdout);
  const stderr = toStringOutput(errorWithOutput.stderr);
  const output = stdout || stderr;
  const lines = output.split('\n');
  return lines.reduce<readonly string[]>(
    (unpublishable, line) =>
      !line.includes('check:publishable') || !line.includes('FAILED')
        ? unpublishable
        : (() => {
            const match = line.match(/@[\w-]+\/[\w-]+/);
            return match ? [...unpublishable, match[0]] : unpublishable;
          })(),
    []
  );
};

const handlePublishableCheckFailure = (error: unknown) =>
  Effect.sync(() => extractUnpublishablePackages(error));

const checkForUnpublishedPackages = pipe(
  Command.make('bunx', 'turbo', 'run', 'check:publishable'),
  Command.string,
  Effect.as([] as readonly string[]),
  Effect.catchAll(handlePublishableCheckFailure)
);

const validateSinglePackageName =
  (changeset: ChangesetInfoInternal, validPackageNames: ReadonlySet<string>, rootName: string) =>
  (pkgName: string): readonly string[] => {
    const isValid = validPackageNames.has(pkgName);
    const isRootPackage = pkgName === rootName;

    return isValid
      ? []
      : isRootPackage
        ? [
            `❌ Changeset ${changeset.filename} references the private monorepo root package: ${pkgName}`,
            '   The monorepo root is private and cannot be published to npm.',
          ]
        : [
            `❌ Changeset ${changeset.filename} references non-existent package: ${pkgName}`,
            '   This package does not exist in the workspace.',
          ];
  };

const validateChangesetPackages = (
  changesets: readonly ChangesetInfoInternal[],
  packages: readonly PackageInternal[],
  rootPackageJson: { readonly name: string }
): readonly string[] => {
  const validPackageNames = new Set(packages.map((p) => p.name));

  return changesets.flatMap((changeset) =>
    changeset.packages.flatMap(
      validateSinglePackageName(changeset, validPackageNames, rootPackageJson.name)
    )
  );
};

const displaySingleError = (terminal: Terminal.Terminal) => (err: string) =>
  terminal.display(`${err}\n`);

const displayErrors = (terminal: Terminal.Terminal, errors: readonly string[]) =>
  pipe(errors, EffectArray.map(displaySingleError(terminal)), Effect.all, Effect.asVoid);

const displaySinglePackage = (terminal: Terminal.Terminal) => (p: PackageInternal) =>
  terminal.display(`   - ${p.name}\n`);

const displayPackages = (terminal: Terminal.Terminal, packages: readonly PackageInternal[]) =>
  pipe(packages, EffectArray.map(displaySinglePackage(terminal)), Effect.all, Effect.asVoid);

const showValidationFailureMessages =
  (errors: readonly string[], packages: readonly PackageInternal[]) =>
  (terminal: Terminal.Terminal) =>
    pipe(
      terminal,
      (t) => t.display('❌ Invalid changesets detected!\n\n'),
      Effect.andThen(displayErrors(terminal, errors)),
      Effect.andThen(
        terminal.display(
          '\nThis would cause the release workflow to fail with:\n"Found changeset for package which is not in the workspace"\n\nTo fix this issue:\n1. Remove or update the invalid changeset file(s)\n2. Only reference packages that exist in packages/ directory\n3. Never reference the monorepo root package\n\nValid packages are:\n'
        )
      ),
      Effect.andThen(displayPackages(terminal, packages)),
      Effect.andThen(Effect.fail('Invalid changesets detected'))
    );

const displayValidationFailure = (
  errors: readonly string[],
  packages: readonly PackageInternal[]
) => pipe(Terminal.Terminal, Effect.flatMap(showValidationFailureMessages(errors, packages)));

const displaySingleFile = (terminal: Terminal.Terminal) => (file: string) =>
  terminal.display(`   - ${file}\n`);

const displayFileList = (terminal: Terminal.Terminal, files: readonly string[]) =>
  pipe(files, EffectArray.map(displaySingleFile(terminal)), Effect.all, Effect.asVoid);

const showMissingChangesetMessages = (terminal: Terminal.Terminal) =>
  pipe(
    terminal,
    (t) => t.display('❌ Validation Failed!\n\n'),
    Effect.andThen(terminal.display('This PR contains code changes but no changesets.\n\n')),
    Effect.andThen(
      terminal.display(
        'Without a changeset, the release workflow will fail because it will\nattempt to publish packages that are already published at their current versions.\n\n'
      )
    ),
    Effect.andThen(
      terminal.display(
        'To fix this issue:\n1. Run: bun changeset\n2. Select the packages that have changed\n3. Choose appropriate version bumps:\n   - patch: for bug fixes and minor updates (including docs)\n   - minor: for new features\n   - major: for breaking changes\n4. Write a summary focused on what consumers need to know\n5. Commit the changeset file\n\n'
      )
    ),
    Effect.andThen(Effect.fail('Missing changesets'))
  );

const displayMissingChangesetError = pipe(
  Terminal.Terminal,
  Effect.flatMap(showMissingChangesetMessages)
);

const displaySingleUnpublishablePackage = (terminal: Terminal.Terminal) => (pkg: string) =>
  terminal.display(`   - ${pkg}\n`);

const displayUnpublishablePackages = (
  terminal: Terminal.Terminal,
  unpublishable: readonly string[]
) =>
  pipe(
    unpublishable,
    EffectArray.map(displaySingleUnpublishablePackage(terminal)),
    Effect.all,
    Effect.asVoid
  );

const showUnpublishableMessages =
  (unpublishable: readonly string[]) => (terminal: Terminal.Terminal) =>
    pipe(
      terminal,
      (t) => t.display('❌ Validation Failed!\n\n'),
      Effect.andThen(terminal.display('The following package versions already exist on npm:\n')),
      Effect.andThen(displayUnpublishablePackages(terminal, unpublishable)),
      Effect.andThen(
        terminal.display(
          '\nThe release workflow would fail trying to republish these versions.\nYou must create a changeset to bump the versions.\n\n'
        )
      ),
      Effect.andThen(Effect.fail('Unpublishable packages'))
    );

const displayUnpublishableError = (unpublishable: readonly string[]) =>
  pipe(Terminal.Terminal, Effect.flatMap(showUnpublishableMessages(unpublishable)));

const displayDocOnlyInfo = (terminal: Terminal.Terminal) =>
  pipe(
    terminal,
    (t) => t.display('\n'),
    Effect.andThen(
      terminal.display('ℹ️  Consider adding a changeset for documentation updates to:\n')
    ),
    Effect.andThen(terminal.display('   - Track the documentation change in version history\n')),
    Effect.andThen(terminal.display('   - Allow users to see docs were updated via npm\n')),
    Effect.andThen(terminal.display('   - Prevent potential CI issues\n\n'))
  );

const showDependencyOnlyMessages = (terminal: Terminal.Terminal) =>
  pipe(
    terminal,
    (t) =>
      t.display(
        '📦 Only dependency updates detected - changeset will be auto-generated during release\n'
      ),
    Effect.andThen(
      terminal.display(
        '\nℹ️  The release workflow will automatically create a changeset for these dependency changes.\n'
      )
    ),
    Effect.andThen(terminal.display('   No manual changeset is required.\n'))
  );

const displayDependencyOnlyChanges = pipe(
  Terminal.Terminal,
  Effect.flatMap(showDependencyOnlyMessages)
);

const showDocOnlyMessages =
  (changesets: readonly ChangesetInfoInternal[]) => (terminal: Terminal.Terminal) =>
    pipe(
      terminal,
      (t) => t.display('📄 Only documentation changes detected - changesets optional\n'),
      Effect.andThen(changesets.length === 0 ? displayDocOnlyInfo(terminal) : Effect.void)
    );

const displaySinglePackageName = (terminal: Terminal.Terminal) => (pkg: string) =>
  terminal.display(`   - ${pkg}\n`);

const displayPackageList = (terminal: Terminal.Terminal, packages: readonly string[]) =>
  pipe(packages, EffectArray.map(displaySinglePackageName(terminal)), Effect.all, Effect.asVoid);

const showChangesetPackagesList =
  (changesets: readonly ChangesetInfoInternal[]) => (terminal: Terminal.Terminal) => {
    const changedPackages = changesets.reduce<ReadonlySet<string>>(
      (acc, changeset) =>
        changeset.packages.reduce((packageSet, pkg) => new Set([...packageSet, pkg]), acc),
      new Set<string>()
    );

    return pipe(
      terminal,
      (t) => t.display('📦 Packages with changesets:\n'),
      Effect.andThen(displayPackageList(terminal, Array.from(changedPackages))),
      Effect.andThen(terminal.display('\n')),
      Effect.as(changedPackages)
    );
  };

const displaySingleMissingDependency = (terminal: Terminal.Terminal) => (dep: string) =>
  terminal.display(`       - ${dep}\n`);

const showMissingDependencies = (terminal: Terminal.Terminal, missing: readonly string[]) =>
  pipe(
    missing,
    EffectArray.map(displaySingleMissingDependency(terminal)),
    Effect.all,
    Effect.asVoid
  );

const displayDependencyError = (terminal: Terminal.Terminal) => (error: MissingDependentError) =>
  pipe(
    terminal,
    (t) => t.display(`  📦 ${error.changed} is being changed\n`),
    Effect.andThen(terminal.display(`     Missing changesets for dependent packages:\n`)),
    Effect.andThen(showMissingDependencies(terminal, error.missing)),
    Effect.andThen(terminal.display('\n'))
  );

const displayDependencyErrors = (
  terminal: Terminal.Terminal,
  dependencyErrors: readonly MissingDependentError[]
) =>
  pipe(
    dependencyErrors,
    EffectArray.map(displayDependencyError(terminal)),
    Effect.all,
    Effect.asVoid
  );

const showDependencyValidationFailure = (
  terminal: Terminal.Terminal,
  dependencyErrors: readonly MissingDependentError[]
) =>
  pipe(
    terminal,
    (t) => t.display('❌ Validation Failed!\n\n'),
    Effect.andThen(
      terminal.display(
        'The following packages have workspace dependencies that also need changesets:\n\n'
      )
    ),
    Effect.andThen(displayDependencyErrors(terminal, dependencyErrors)),
    Effect.andThen(
      terminal.display(
        'To fix this issue:\n1. Create a changeset that includes ALL affected packages:\n   bun changeset\n2. Select both the changed packages and their dependents listed above\n3. Choose appropriate version bumps (usually patch for dependents)\n4. Write a consumer-focused summary of changes\n5. Commit the changeset file\n\nThis prevents npm publish failures where dependent packages\nstill reference old versions of their dependencies.\n\n'
      )
    ),
    Effect.andThen(Effect.fail('Missing dependent changesets'))
  );

const buildDependencyError =
  (
    changedPackages: ReadonlySet<string>,
    packageDependencyMap: Readonly<Record<string, readonly string[]>>
  ) =>
  (
    errors: readonly MissingDependentError[],
    changedPackage: string
  ): readonly MissingDependentError[] => {
    const dependentNames = packageDependencyMap[changedPackage] || [];
    const missingDependents = dependentNames.filter((dep) => !changedPackages.has(dep));

    return missingDependents.length === 0
      ? errors
      : [
          ...errors,
          {
            changed: changedPackage,
            missing: missingDependents,
          },
        ];
  };

const checkDependencyErrors =
  (
    changedPackages: ReadonlySet<string>,
    packageDependencyMap: Readonly<Record<string, readonly string[]>>
  ) =>
  (terminal: Terminal.Terminal) => {
    const dependencyErrors = Array.from(changedPackages).reduce<readonly MissingDependentError[]>(
      buildDependencyError(changedPackages, packageDependencyMap),
      []
    );

    return Effect.if(dependencyErrors.length === 0, {
      onTrue: () => Effect.void,
      onFalse: () => showDependencyValidationFailure(terminal, dependencyErrors),
    });
  };

const showSuccessMessages =
  (changesets: readonly ChangesetInfoInternal[]) => (terminal: Terminal.Terminal) =>
    pipe(
      terminal,
      (t) => t.display('✅ Changeset validation passed!\n'),
      Effect.andThen(
        changesets.length > 0
          ? terminal.display('   All changesets include necessary dependent packages.\n')
          : Effect.void
      )
    );

const displaySuccess = (changesets: readonly ChangesetInfoInternal[]) =>
  pipe(Terminal.Terminal, Effect.flatMap(showSuccessMessages(changesets)));

const validateDependencies =
  (changedPackages: ReadonlySet<string>) =>
  (packageDependencyMap: Readonly<Record<string, readonly string[]>>) =>
    pipe(
      Terminal.Terminal,
      Effect.flatMap(checkDependencyErrors(changedPackages, packageDependencyMap))
    );

const validatePackageDependencies = (changedPackages: ReadonlySet<string>) =>
  pipe(
    // eslint-disable-next-line effect/no-intermediate-effect-variables -- Script pattern: effect reused in main program logic
    getPackageDependencyMap,
    Effect.flatMap(validateDependencies(changedPackages))
  );

const validateChangesetsFlow = (changesets: readonly ChangesetInfoInternal[]) =>
  pipe(
    Terminal.Terminal,
    Effect.flatMap(showChangesetPackagesList(changesets)),
    Effect.flatMap(validatePackageDependencies),
    Effect.andThen(displaySuccess(changesets))
  );

const checkUnpublishableWhenNoChangesets =
  (changesets: readonly ChangesetInfoInternal[]) => (unpublishable: readonly string[]) =>
    unpublishable.length > 0 && changesets.length === 0
      ? displayUnpublishableError(unpublishable)
      : Effect.void;

const validateAfterCheckingPublishable = (changesets: readonly ChangesetInfoInternal[]) =>
  pipe(
    // eslint-disable-next-line effect/no-intermediate-effect-variables -- Script pattern: effect reused in main program logic
    checkForUnpublishedPackages,
    Effect.flatMap(checkUnpublishableWhenNoChangesets(changesets))
  );

const showChangedFilesList = (changedFiles: readonly string[]) => (terminal: Terminal.Terminal) => {
  const filesToShow = changedFiles
    .filter((f) => !f.startsWith('.changeset/') || f === '.changeset/config.json')
    .slice(0, 10);
  const moreFilesMessage =
    changedFiles.length > 10 ? `   ... and ${changedFiles.length - 10} more files\n\n` : '\n';
  return pipe(
    terminal,
    (t) => t.display('📝 Code changes detected in:\n'),
    Effect.andThen(displayFileList(terminal, filesToShow)),
    Effect.andThen(terminal.display(moreFilesMessage))
  );
};

const validateWithNoChangesets = (
  changedFiles: readonly string[],
  packages: readonly PackageInternal[],
  rootDir: string
) =>
  pipe(
    areAllChangesDependencyOnly(changedFiles, packages, rootDir),
    Effect.flatMap((isDepOnly) =>
      isDepOnly ? displayDependencyOnlyChanges : displayMissingChangesetError
    )
  );

const validateCodeChanges = (
  changedFiles: readonly string[],
  changesets: readonly ChangesetInfoInternal[],
  packages: readonly PackageInternal[],
  rootDir: string
) =>
  pipe(
    Terminal.Terminal,
    Effect.flatMap(showChangedFilesList(changedFiles)),
    Effect.andThen(
      changesets.length === 0
        ? validateWithNoChangesets(changedFiles, packages, rootDir)
        : validateAfterCheckingPublishable(changesets)
    ),
    Effect.andThen(changesets.length > 0 ? validateChangesetsFlow(changesets) : Effect.void)
  );

const validateDocChanges = (changesets: readonly ChangesetInfoInternal[]) =>
  pipe(
    Terminal.Terminal,
    Effect.flatMap(showDocOnlyMessages(changesets)),
    Effect.andThen(changesets.length > 0 ? validateChangesetsFlow(changesets) : Effect.void)
  );

const displayNoChangesMessage = pipe(
  Terminal.Terminal,
  Effect.flatMap((t) =>
    t.display('No changes detected. This might not be a PR or might be the first commit.\n')
  )
);

const handleNoCodeChanges = (
  changedFiles: readonly string[],
  changesets: readonly ChangesetInfoInternal[]
) =>
  Effect.if(changedFiles.length === 0, {
    onTrue: () => displayNoChangesMessage,
    onFalse: () => validateDocChanges(changesets),
  });

const processChangedFiles = (
  changedFiles: readonly string[],
  changesets: readonly ChangesetInfoInternal[],
  packages: readonly PackageInternal[],
  rootDir: string
) =>
  pipe(
    hasCodeChanges(changedFiles, packages, rootDir),
    Effect.flatMap((hasChanges) =>
      Effect.if(hasChanges, {
        onTrue: () => validateCodeChanges(changedFiles, changesets, packages, rootDir),
        onFalse: () => handleNoCodeChanges(changedFiles, changesets),
      })
    )
  );

const handleChangedFiles = (
  changedFiles: readonly string[],
  changesets: readonly ChangesetInfoInternal[],
  packages: readonly PackageInternal[],
  rootDir: string
) =>
  Effect.if(changedFiles.length > 0, {
    onTrue: () => processChangedFiles(changedFiles, changesets, packages, rootDir),
    onFalse: () => handleNoCodeChanges(changedFiles, changesets),
  });

const validateChangesetLogic =
  (
    packages: readonly PackageInternal[],
    changesets: readonly ChangesetInfoInternal[],
    changedFiles: readonly string[],
    rootDir: string
  ) =>
  (rootPackageJson: { readonly name: string }) => {
    const errors = validateChangesetPackages(changesets, packages, rootPackageJson);

    return Effect.if(errors.length > 0, {
      onTrue: () => displayValidationFailure(errors, packages),
      onFalse: () => handleChangedFiles(changedFiles, changesets, packages, rootDir),
    });
  };

// Wrapper provides type safety for JSON.parse (returns any)
// eslint-disable-next-line effect/no-eta-expansion -- JSON.parse is external and cannot be inlined
const parseRootPackageJson = (content: string) => JSON.parse(content);

const readRootPackageJson = (fs: FileSystem.FileSystem, path: Path.Path, rootDir: string) =>
  pipe(path.join(rootDir, 'package.json'), fs.readFileString, Effect.map(parseRootPackageJson));

const displayValidationStart = () =>
  pipe(
    Terminal.Terminal,
    Effect.flatMap((terminal) =>
      terminal.display('🔍 Validating changesets and release readiness...\n\n')
    )
  );

const validateWithRootPackage = (
  packages: readonly PackageInternal[],
  changesets: readonly ChangesetInfoInternal[],
  changedFiles: readonly string[],
  fs: FileSystem.FileSystem,
  path: Path.Path,
  rootDir: string
) =>
  pipe(
    readRootPackageJson(fs, path, rootDir),
    Effect.flatMap(validateChangesetLogic(packages, changesets, changedFiles, rootDir))
  );

const runValidationLogic = ([packages, changesets, changedFiles, [fs, path, rootDir]]: readonly [
  readonly PackageInternal[],
  readonly ChangesetInfoInternal[],
  readonly string[],
  readonly [FileSystem.FileSystem, Path.Path, string],
]) => validateWithRootPackage(packages, changesets, changedFiles, fs, path, rootDir);

const validateChangesets = pipe(
  Terminal.Terminal,
  Effect.andThen(
    Effect.all([
      getAllPackages,
      getChangesets,
      getChangedFiles,
      Effect.all([FileSystem.FileSystem, Path.Path, getRootDir] as const),
    ] as const)
  ),
  Effect.tap(displayValidationStart),
  Effect.flatMap(runValidationLogic)
);

const program = pipe(
  // eslint-disable-next-line effect/no-intermediate-effect-variables -- Script pattern: effect reused in main program logic
  validateChangesets,
  Effect.provide(BunContext.layer)
);

// eslint-disable-next-line effect/no-intermediate-effect-variables -- Script entry point pattern
BunRuntime.runMain(program);
