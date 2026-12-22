# @codeforbreakfast/eventsourcing-store-filesystem

## 0.2.8

### Patch Changes

- [#394](https://github.com/CodeForBreakfast/eventsourcing/pull/394) [`f982c43`](https://github.com/CodeForBreakfast/eventsourcing/commit/f982c433a106b9b6fc12cb625dc9223dabf8e537) Thanks [@GraemeF](https://github.com/GraemeF)! - Include the MIT licence text in each published package. The packages already declared MIT, but shipped without the licence file.

- Updated dependencies:

  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-commands
  - Updated `@codeforbreakfast/eventsourcing-commands` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-aggregates
  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-aggregates
  - Updated `@codeforbreakfast/eventsourcing-transport-websocket` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-websocket
  - Updated `@codeforbreakfast/eventsourcing-protocol` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-websocket
  - Updated `@codeforbreakfast/eventsourcing-transport` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-websocket
  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-testing-contracts
  - Updated `@codeforbreakfast/eventsourcing-transport` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-testing-contracts
  - Updated `@codeforbreakfast/eventsourcing-commands` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-protocol
  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-protocol
  - Updated `@codeforbreakfast/eventsourcing-transport` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-protocol
  - Updated `@codeforbreakfast/eventsourcing-transport` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-transport-inmemory
  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-store-inmemory
  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-projections
  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-store-postgres
  - Updated `@codeforbreakfast/eventsourcing-transport` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-transport-websocket
  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-store-filesystem
  - Updated `@codeforbreakfast/eventsourcing-store` from workspace:* to workspace:^ in @codeforbreakfast/eventsourcing-server

- [#450](https://github.com/CodeForBreakfast/eventsourcing/pull/450) [`6abbc83`](https://github.com/CodeForBreakfast/eventsourcing/commit/6abbc8395da0eb16d86095e6cd4ed834402f79e2) Thanks [@GraemeF](https://github.com/GraemeF)! - Fix lost events on new subscriptions. An event appended after `subscribe` or `subscribeAll` returned, but before the returned stream started running, never reached the subscriber. A `subscribe` stream now delivers every event appended after the call returns exactly once, whenever you start running it.

  A `subscribeAll` stream delivers what was published since the call returned from a buffer of the 1024 most recent events. If you start running it after more events than that, it loses the oldest of them and logs a warning.

  Appends to the same store now run one at a time. A subscriber that falls 256 events behind therefore stalls appends to every stream in the store until it catches up, not only appends to its own stream.

- [#482](https://github.com/CodeForBreakfast/eventsourcing/pull/482) [`9bda0aa`](https://github.com/CodeForBreakfast/eventsourcing/commit/9bda0aa10dd14c841bd251a894a54b110f464002) Thanks [@GraemeF](https://github.com/GraemeF)! - The package installs with npm again. Earlier releases depended on their sibling `@codeforbreakfast` packages through `workspace:*`, a range npm cannot resolve, so `npm install` failed. The package now depends on each sibling by version, such as `^0.9.3`.

- [#389](https://github.com/CodeForBreakfast/eventsourcing/pull/389) [`12e788d`](https://github.com/CodeForBreakfast/eventsourcing/commit/12e788d7b7820a7e70fc8781dccb955fca84c271) Thanks [@GraemeF](https://github.com/GraemeF)! - Widen `@effect/platform` peer dependency range from explicit minor versions to `>=0.90.0 <1.0.0`.

  This makes the packages more consumer-friendly by automatically supporting new Effect platform releases without requiring a library update, while still maintaining compatibility with versions 0.90.0 and above.

- Updated dependencies [[`f982c43`](https://github.com/CodeForBreakfast/eventsourcing/commit/f982c433a106b9b6fc12cb625dc9223dabf8e537), [`42621e4`](https://github.com/CodeForBreakfast/eventsourcing/commit/42621e494b692347ecf20e19405f2a16aaea6e53), [`6abbc83`](https://github.com/CodeForBreakfast/eventsourcing/commit/6abbc8395da0eb16d86095e6cd4ed834402f79e2), [`e476aa7`](https://github.com/CodeForBreakfast/eventsourcing/commit/e476aa7336f3836ab9ad5c8d4ecb7cd891e8f613), [`80342db`](https://github.com/CodeForBreakfast/eventsourcing/commit/80342dbee932e386211edf0d6a9f1f5dfb11f1e9), [`12e788d`](https://github.com/CodeForBreakfast/eventsourcing/commit/12e788d7b7820a7e70fc8781dccb955fca84c271)]:
  - @codeforbreakfast/eventsourcing-store@0.9.4

## 0.2.7

### Patch Changes

- [#360](https://github.com/CodeForBreakfast/eventsourcing/pull/360) [`524e2b3`](https://github.com/CodeForBreakfast/eventsourcing/commit/524e2b36befc0239d661f60ae7b92f3f47f761ee) Thanks [@renovate](https://github.com/apps/renovate)! - Update Effect ecosystem dependencies to latest versions:
  - effect: 3.18.4 -> 3.19.9
  - @effect/platform: 0.92.1 -> 0.93.6
  - @effect/platform-bun: 0.81.1 -> 0.86.0
  - @effect/sql: 0.46.0 -> 0.48.6
  - @effect/sql-pg: 0.47.0 -> 0.49.7
  - @effect/cli: 0.71.0 -> 0.72.1
  - @effect/experimental: 0.56.0 -> 0.57.11

  Added new peer dependencies required by @effect/platform-bun:
  - @effect/cluster: 0.55.0
  - @effect/rpc: 0.72.2
  - @effect/workflow: 0.15.0

- Updated dependencies [[`524e2b3`](https://github.com/CodeForBreakfast/eventsourcing/commit/524e2b36befc0239d661f60ae7b92f3f47f761ee)]:
  - @codeforbreakfast/eventsourcing-store@0.9.3

## 0.2.6

### Patch Changes

- [#381](https://github.com/CodeForBreakfast/eventsourcing/pull/381) [`9849132`](https://github.com/CodeForBreakfast/eventsourcing/commit/9849132e78732f795aa15d3d8053baae92e97d0b) Thanks [@GraemeF](https://github.com/GraemeF)! - Rename package from `@codeforbreakfast/buntest` to `@codeforbreakfast/bun-test-effect` and prepare for public npm release.

  **Migration:** Update your imports from `@codeforbreakfast/buntest` to `@codeforbreakfast/bun-test-effect`.

  This release makes the package publicly available on npm with:
  - Effect-aware test runners (`it.effect`, `it.scoped`, `it.live`, `it.scopedLive`)
  - Layer sharing across tests with `it.layer()`
  - Effect-native assertions (`expectSome`, `expectNone`, `expectRight`, `expectLeft`, `assertEqual`)
  - ESLint rules for Effect testing best practices
  - Silent logger utility for suppressing test output

- Updated dependencies [[`9849132`](https://github.com/CodeForBreakfast/eventsourcing/commit/9849132e78732f795aa15d3d8053baae92e97d0b)]:
  - @codeforbreakfast/eventsourcing-store@0.9.2

## 0.2.5

### Patch Changes

- [#337](https://github.com/CodeForBreakfast/eventsourcing/pull/337) [`06235ad`](https://github.com/CodeForBreakfast/eventsourcing/commit/06235ad9ac3d06dc1d0b513d48f585cff696c6b4) Thanks [@GraemeF](https://github.com/GraemeF)! - Bump version for dependency update

  Internal dependency `@codeforbreakfast/eventsourcing-transport-inmemory` was updated with test refactorings. No functional changes to this package.

- Updated dependencies [[`06235ad`](https://github.com/CodeForBreakfast/eventsourcing/commit/06235ad9ac3d06dc1d0b513d48f585cff696c6b4)]:
  - @codeforbreakfast/eventsourcing-store@0.9.1

## 0.2.4

### Patch Changes

- [#332](https://github.com/CodeForBreakfast/eventsourcing/pull/332) [`e177936`](https://github.com/CodeForBreakfast/eventsourcing/commit/e177936ba898dcf8dfdaabbf413cd483cd5b90b7) Thanks [@GraemeF](https://github.com/GraemeF)! - Introduce `StreamEvent<T>` type to consolidate event-with-position pattern

  This change introduces a new `StreamEvent<T>` type that represents an event with its stream position metadata. This replaces the verbose `{ readonly position: EventStreamPosition; readonly event: T }` pattern used throughout the codebase.

  **What changed:**
  - Added `StreamEvent<T>` type and Schema to `@codeforbreakfast/eventsourcing-store`
  - Updated `EventStore.subscribeAll()` to return `Stream<StreamEvent<T>>` instead of `Stream<{ position, event }>`
  - Refactored internal implementations in postgres, inmemory, and filesystem stores to use the new type
  - Removed redundant object mapping in SQL event store subscription

  **Migration:**
  If you're using `EventStore.subscribeAll()`, you can now use the `StreamEvent<T>` type for better type inference:

  ```typescript
  // Before
  type EventWithPos = { readonly position: EventStreamPosition; readonly event: MyEvent };

  // After
  import { type StreamEvent } from '@codeforbreakfast/eventsourcing-store';
  type EventWithPos = StreamEvent<MyEvent>;
  ```

  The change is backward compatible as the structure remains identical.

- Updated dependencies [[`e177936`](https://github.com/CodeForBreakfast/eventsourcing/commit/e177936ba898dcf8dfdaabbf413cd483cd5b90b7)]:
  - @codeforbreakfast/eventsourcing-store@0.9.0

## 0.2.3

### Patch Changes

- [#281](https://github.com/CodeForBreakfast/eventsourcing/pull/281) [`3de03fa`](https://github.com/CodeForBreakfast/eventsourcing/commit/3de03fa652e0b6fde85fd402fb82b33828e9ec95) Thanks [@renovate](https://github.com/apps/renovate)! - Update type-fest dependency to v5.1.0, which includes new utility types (TupleOf, Xor, SplitOnRestElement) and improvements to existing types (PartialDeep, IsEqual, FixedLengthArray). This internal dependency update has no impact on the public API of these packages.

- Updated dependencies [[`3de03fa`](https://github.com/CodeForBreakfast/eventsourcing/commit/3de03fa652e0b6fde85fd402fb82b33828e9ec95)]:
  - @codeforbreakfast/eventsourcing-store@0.8.5

## 0.2.2

### Patch Changes

- [#278](https://github.com/CodeForBreakfast/eventsourcing/pull/278) [`5fdd207`](https://github.com/CodeForBreakfast/eventsourcing/commit/5fdd207a40c5e5f7b6ec8102f28e8d729a56290f) Thanks [@GraemeF](https://github.com/GraemeF)! - Fixed TypeScript declaration file generation to ensure all packages publish with complete type definitions. This resolves an issue where some type declaration files were missing from published packages, which could cause TypeScript errors when importing these packages.

- Updated dependencies [[`5fdd207`](https://github.com/CodeForBreakfast/eventsourcing/commit/5fdd207a40c5e5f7b6ec8102f28e8d729a56290f)]:
  - @codeforbreakfast/eventsourcing-store@0.8.4

## 0.2.1

### Patch Changes

- [#259](https://github.com/CodeForBreakfast/eventsourcing/pull/259) [`df504f3`](https://github.com/CodeForBreakfast/eventsourcing/commit/df504f3658772dbb7f5c6538288d67a7f85a29d2) Thanks [@GraemeF](https://github.com/GraemeF)! - Add Effect-native assertions and new ESLint rules

  **New Features:**
  - **buntest**: Added Effect-native assertion utilities (`expectEffect`, `toSucceedWith`, `toFailWith`) and a new ESLint rule `prefer-effect-assertions` to enforce their usage
  - **eslint-effect**: Added two new rules: `no-effect-if-option-check` and `prefer-get-or-undefined`

  **Bug Fixes & Improvements:**
  - Replaced `Effect.sync(expect())` patterns with Effect-native assertions across test suites
  - Removed unnecessary function aliases to improve code readability
  - Fixed nested pipe calls and redundant Effect.sync wrappers

- Updated dependencies [[`df504f3`](https://github.com/CodeForBreakfast/eventsourcing/commit/df504f3658772dbb7f5c6538288d67a7f85a29d2)]:
  - @codeforbreakfast/eventsourcing-store@0.8.3

## 0.2.0

### Minor Changes

- [#247](https://github.com/CodeForBreakfast/eventsourcing/pull/247) [`75a1402`](https://github.com/CodeForBreakfast/eventsourcing/commit/75a140291015876f34014f264f2d3718bda5fb65) Thanks [@GraemeF](https://github.com/GraemeF)! - Add filesystem-based event store implementation for learning and debugging

  This new package provides a simple filesystem-based event store that stores events as human-readable JSON files. Each stream gets its own directory, and events are stored as sequentially numbered files (0.json, 1.json, etc.).

  **Features:**
  - Human-readable JSON storage format
  - Stream-based directory organization
  - Full EventStore interface implementation
  - Concurrency conflict detection
  - Perfect for understanding event sourcing concepts

  **Limitations:**
  - Not recommended for production use
  - Live subscriptions work only within a single process (uses in-memory PubSub)
  - Performance not optimized for large event volumes

  This implementation is ideal for:
  - Learning event sourcing concepts
  - Debugging event streams by inspecting files directly
  - Quick prototyping
  - Educational demonstrations

  For production use, consider `@codeforbreakfast/eventsourcing-store-postgres` or `@codeforbreakfast/eventsourcing-store-inmemory` for testing.

### Patch Changes

- Updated dependencies []:
  - @codeforbreakfast/eventsourcing-store@0.8.2
