import { assertEqual, describe, it } from '@codeforbreakfast/bun-test-effect';
import { FileSystem } from '@effect/platform';
import { BunContext } from '@effect/platform-bun';
import { Effect, Schema, pipe } from 'effect';

const BunPins = Schema.parseJson(
  Schema.Struct({
    packageManager: Schema.String,
    devDependencies: Schema.Struct({ bun: Schema.String }),
  })
);

type BunPins = typeof BunPins.Type;

const pinsAgree = ({ packageManager, devDependencies }: BunPins) =>
  pipe(packageManager, assertEqual(`bun@${devDependencies.bun}`));

describe('the pinned Bun version', () => {
  it.effect('is the same in packageManager and devDependencies', () =>
    pipe(
      FileSystem.FileSystem,
      Effect.andThen((fs) => fs.readFileString(`${import.meta.dir}/../package.json`)),
      Effect.andThen(Schema.decodeUnknown(BunPins)),
      Effect.andThen(pinsAgree),
      Effect.provide(BunContext.layer)
    )
  );
});
