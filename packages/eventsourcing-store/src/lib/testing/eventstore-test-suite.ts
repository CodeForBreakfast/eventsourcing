import {
  Cause,
  Chunk,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  ParseResult,
  Schema,
  Stream,
  pipe,
  Ref,
} from 'effect';
import { beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { EventStreamId, EventStreamPosition, type StreamEvent, beginning } from '../streamTypes';
import { type EventStore, ConcurrencyConflictError } from '../eventstore';

// Helper functions for converting stream events
const toArraySafely = Chunk.toReadonlyArray;

const Id = {
  randomPart: () => Math.random().toString(36).substring(7),
};

export const newEventStreamId = () =>
  pipe(`stream_${Id.randomPart()}`, Schema.decode(EventStreamId));

type FooEvent = { readonly bar: string };

const readStreamFromBeginning =
  (streamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>) =>
  (eventstore: EventStore<FooEvent>) =>
    pipe(
      streamId,
      Effect.flatMap(beginning),
      Effect.flatMap(eventstore.read),
      Effect.flatMap(Stream.runCollect)
    );

const appendEventsToStream =
  (events: readonly FooEvent[], position: EventStreamPosition) =>
  (eventstore: EventStore<FooEvent>) => {
    const stream = Stream.make(...events);
    return pipe(stream, Stream.run(eventstore.append(position)));
  };

const subscribeAndTakeEvents =
  (count: number, receivedEventsRef: Ref.Ref<Chunk.Chunk<FooEvent>>) =>
  (stream: Stream.Stream<FooEvent, unknown, never>) =>
    pipe(
      stream,
      Stream.take(count),
      Stream.tap((event) => Ref.update(receivedEventsRef, Chunk.append(event))),
      Stream.runDrain
    );

const takeAndCollectStreamEvents =
  (count: number) => (stream: Stream.Stream<FooEvent, unknown, never>) =>
    pipe(stream, Stream.take(count), Stream.runCollect);

const readFromPosition =
  (streamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>, eventNumber: number) =>
  (eventstore: EventStore<FooEvent>) =>
    pipe(
      streamId,
      Effect.map((streamId) => ({ streamId, eventNumber })),
      Effect.flatMap(eventstore.read),
      Effect.flatMap(takeAndCollectStreamEvents(2))
    );

const createWrongEndPosition = (streamId: EventStreamId) =>
  pipe(
    streamId,
    beginning,
    Effect.map((streamBeginning: EventStreamPosition) => ({
      streamId: streamBeginning.streamId,
      eventNumber: 10,
    }))
  );

const subscribeFromBeginning =
  (streamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>) =>
  (eventstore: EventStore<FooEvent>) =>
    pipe(streamId, Effect.flatMap(beginning), Effect.flatMap(eventstore.subscribe));

const takeZeroAndDrain =
  (receivedEventsRef: Ref.Ref<Chunk.Chunk<FooEvent>>) =>
  (stream: Stream.Stream<FooEvent, unknown, never>) =>
    pipe(
      stream,
      Stream.take(0),
      Stream.tap((event) => Ref.update(receivedEventsRef, Chunk.append(event))),
      Stream.runDrain
    );

const readAndTakeZeroEvents =
  (
    streamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>,
    receivedEventsRef: Ref.Ref<Chunk.Chunk<FooEvent>>
  ) =>
  (eventstore: EventStore<FooEvent>) =>
    pipe(
      streamId,
      Effect.flatMap(beginning),
      Effect.flatMap(eventstore.read),
      Effect.flatMap(takeZeroAndDrain(receivedEventsRef))
    );

const appendEventsAtPosition =
  (events: readonly FooEvent[], store: EventStore<FooEvent>) => (pos: EventStreamPosition) =>
    pipe(store, appendEventsToStream(events, pos));

const writeEventsAtBeginning =
  (streamId: EventStreamId, events: readonly FooEvent[]) => (store: EventStore<FooEvent>) =>
    pipe(streamId, beginning, Effect.flatMap(appendEventsAtPosition(events, store)));

const subscribeAtPosition =
  (position: EventStreamPosition, receivedEventsRef: Ref.Ref<Chunk.Chunk<FooEvent>>) =>
  (store: EventStore<FooEvent>) => {
    const subscription = store.subscribe(position);
    return pipe(subscription, Effect.flatMap(subscribeAndTakeEvents(3, receivedEventsRef)));
  };

const expectConflictError = (error: unknown) => {
  expect(error).toBeInstanceOf(ConcurrencyConflictError);
};

const appendAndExpectConflict =
  (events: readonly FooEvent[], position: EventStreamPosition) =>
  (eventstore: EventStore<FooEvent>) =>
    pipe(
      eventstore,
      appendEventsToStream(events, position),
      Effect.flip,
      Effect.map(expectConflictError)
    );

const subscribeFromBeginningAndTake =
  (
    streamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>,
    count: number,
    receivedEventsRef: Ref.Ref<Chunk.Chunk<FooEvent>>
  ) =>
  (eventstore: EventStore<FooEvent>) =>
    pipe(
      eventstore,
      subscribeFromBeginning(streamId),
      Effect.flatMap(subscribeAndTakeEvents(count, receivedEventsRef))
    );

const eventBeforeSubscribe = { bar: 'appended-before-subscribe' };
const eventInGap = { bar: 'appended-after-subscribe-before-run' };
const eventWhileRunning = { bar: 'appended-while-running' };

/**
 * Long enough for a store that delivers appends asynchronously, such as by database
 * notification, to have finished delivering the gap event before the stream runs.
 */
const gapBeforeRunning = Duration.millis(200);

const appendOneEvent =
  (eventstore: EventStore<FooEvent>, streamId: EventStreamId, eventNumber: number) =>
  (event: FooEvent) =>
    pipe(eventstore, appendEventsToStream([event], { streamId, eventNumber }));

/**
 * Long enough for every event the test appends, and any repeat of one, to have arrived.
 */
const collectingFor = Duration.seconds(1);

const collectEverythingThatArrives = <A>(stream: Stream.Stream<A, unknown, never>) =>
  pipe(
    stream,
    Stream.interruptAfter(collectingFor),
    Stream.runCollect,
    Effect.map(Chunk.toReadonlyArray)
  );

/**
 * Runs a subscription that was taken before an event was appended in the gap, appends one more
 * event once the gap event arrives, and collects everything that arrives in a fixed window, so
 * a repeat of any event shows up in the result.
 */
const runAndAppendOnceGapEventArrives =
  (appendWhileRunning: Effect.Effect<unknown, unknown, never>) =>
  (stream: Stream.Stream<FooEvent, unknown, never>) =>
    pipe(
      stream,
      Stream.tap((event) => (event.bar === eventInGap.bar ? appendWhileRunning : Effect.void)),
      collectEverythingThatArrives
    );

const subscribeAppendInGapThenRun = (streamId: EventStreamId) =>
  Effect.gen(function* () {
    const eventstore = yield* FooEventStore;
    const append = (eventNumber: number) => appendOneEvent(eventstore, streamId, eventNumber);
    yield* append(0)(eventBeforeSubscribe);
    const subscription = yield* eventstore.subscribe({ streamId, eventNumber: 0 });
    yield* append(1)(eventInGap);
    yield* Effect.sleep(gapBeforeRunning);
    return yield* pipe(subscription, runAndAppendOnceGapEventArrives(append(2)(eventWhileRunning)));
  });

const eventsOfStream =
  (streamId: EventStreamId) => (stream: Stream.Stream<StreamEvent<FooEvent>, unknown, never>) =>
    pipe(
      stream,
      Stream.filter(({ position }) => position.streamId === streamId),
      Stream.map(({ event }) => event)
    );

const subscribeAllAppendInGapThenRun = (streamId: EventStreamId) =>
  Effect.gen(function* () {
    const eventstore = yield* FooEventStore;
    const append = (eventNumber: number) => appendOneEvent(eventstore, streamId, eventNumber);
    const subscription = yield* eventstore.subscribeAll();
    yield* append(0)(eventInGap);
    yield* Effect.sleep(gapBeforeRunning);
    return yield* pipe(
      subscription,
      eventsOfStream(streamId),
      runAndAppendOnceGapEventArrives(append(1)(eventWhileRunning))
    );
  });

const burstEvents = Array.from({ length: 20 }, (_, i) => ({ bar: `burst-${i}` }));

const appendBurstOneAtATime = (eventstore: EventStore<FooEvent>, streamId: EventStreamId) =>
  Effect.forEach(
    burstEvents,
    (event, eventNumber) => appendOneEvent(eventstore, streamId, eventNumber)(event),
    { discard: true }
  );

/**
 * Runs the stream straight after a burst of appends, so that some of them are still being
 * delivered live while the stream reads what is already stored.
 */
const subscribeAppendBurstThenRunAtOnce = (streamId: EventStreamId) =>
  Effect.gen(function* () {
    const eventstore = yield* FooEventStore;
    const subscription = yield* eventstore.subscribe({ streamId, eventNumber: 0 });
    yield* appendBurstOneAtATime(eventstore, streamId);
    return yield* collectEverythingThatArrives(subscription);
  });

const subscribeAllAppendBurstThenRunAtOnce = (streamId: EventStreamId) =>
  Effect.gen(function* () {
    const eventstore = yield* FooEventStore;
    const subscription = yield* eventstore.subscribeAll();
    yield* appendBurstOneAtATime(eventstore, streamId);
    return yield* pipe(subscription, eventsOfStream(streamId), collectEverythingThatArrives);
  });

type FooStream = Stream.Stream<FooEvent, unknown, never>;
type FooSubscription = Effect.Effect<FooStream, unknown, never>;

const forkSubscriberThatRunsWhenAllowed = (
  mayRun: Deferred.Deferred<void>,
  subscribe: FooSubscription,
  whileRunning: (stream: FooStream) => FooStream
) =>
  Effect.gen(function* () {
    const subscribed = yield* Deferred.make<void>();
    const subscriber = yield* pipe(
      subscribe,
      Effect.tap(() => Deferred.succeed(subscribed, undefined)),
      Effect.tap(() => Deferred.await(mayRun)),
      Effect.map(whileRunning),
      Effect.flatMap(collectEverythingThatArrives),
      Effect.fork
    );
    yield* Deferred.await(subscribed);
    return subscriber;
  });

/**
 * Takes two subscriptions and appends an event before either stream runs. One subscriber closes
 * once both have received that event, and only then is another appended, so the staying
 * subscriber can receive the second event only from its live feed.
 */
const appendAroundOneOfTwoSubscribersClosing =
  (subscribeTo: (eventstore: EventStore<FooEvent>, streamId: EventStreamId) => FooSubscription) =>
  (streamId: EventStreamId) =>
    Effect.gen(function* () {
      const eventstore = yield* FooEventStore;
      const append = (eventNumber: number) => appendOneEvent(eventstore, streamId, eventNumber);
      const subscribe = subscribeTo(eventstore, streamId);
      const mayRun = yield* Deferred.make<void>();
      const stayingIsLive = yield* Deferred.make<void>();
      const closing = yield* forkSubscriberThatRunsWhenAllowed(mayRun, subscribe, (stream) =>
        pipe(
          stream,
          Stream.tap(() => Deferred.await(stayingIsLive)),
          Stream.take(1)
        )
      );
      const staying = yield* forkSubscriberThatRunsWhenAllowed(
        mayRun,
        subscribe,
        Stream.tap(() => Deferred.succeed(stayingIsLive, undefined))
      );
      yield* append(0)(eventInGap);
      yield* Deferred.succeed(mayRun, undefined);
      const receivedByClosing = yield* Fiber.join(closing);
      yield* append(1)(eventWhileRunning);
      const receivedByStaying = yield* Fiber.join(staying);
      return { receivedByClosing, receivedByStaying };
    });

const forkSubscriptionCollecting = (store: EventStore<FooEvent>, position: EventStreamPosition) =>
  pipe(position, store.subscribe, Effect.flatMap(collectEverythingThatArrives), Effect.fork);

const subscribeTwiceThenAppend =
  (events: readonly FooEvent[], position: EventStreamPosition) => (store: EventStore<FooEvent>) =>
    pipe(
      [forkSubscriptionCollecting(store, position), forkSubscriptionCollecting(store, position)],
      Effect.all,
      Effect.tap(() => pipe(100, Duration.millis, Effect.sleep)),
      Effect.tap(() => appendEventsToStream(events, position)(store)),
      Effect.flatMap(Fiber.joinAll)
    );

export class FooEventStore extends Effect.Tag('FooEventStore')<
  FooEventStore,
  EventStore<FooEvent>
>() {}

/**
 * Options for configuring the EventStore test suite
 */
export interface EventStoreTestOptions {
  /**
   * Whether the implementation supports horizontal scaling with multiple instances.
   * Set to false for in-memory implementations that don't have a shared backend.
   * @default true
   */
  readonly supportsHorizontalScaling?: boolean;
}

/**
 * Reusable test suite for EventStore implementations
 *
 * @param name - Display name for the implementation (e.g., "In-memory", "PostgreSQL")
 * @param makeEventStore - Function that returns a Layer providing the EventStore implementation
 * @param options - Optional configuration for the test suite
 */
export function runEventStoreTestSuite<E>(
  name: string,
  makeEventStore: () => Layer.Layer<FooEventStore, E, unknown>,
  options: EventStoreTestOptions = {}
) {
  const { supportsHorizontalScaling = true } = options;
  describe(`${name} EventStore`, () => {
    let eventstore: Layer.Layer<FooEventStore, E, unknown>;

    const runPromiseWithEventStore = <A, E2>(
      effect: Effect.Effect<A, E2, FooEventStore>
    ): Promise<A> =>
      // After providing the eventstore Layer, we get Effect<A, E2 | E, unknown>
      // We need to handle the unknown requirement - assume test caller provides complete Layer
      // Type assertion needed because we can't statically know the Layer's requirements
      pipe(
        effect,
        Effect.provide(eventstore),
        (e) => e as Effect.Effect<A, E2 | E, never>,
        Effect.runPromise
      );

    beforeAll(() => {
      eventstore = makeEventStore();
    });

    describe('appending events to the beginning of an empty stream', () => {
      let streamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>;
      let streamBeginning: EventStreamPosition;
      let result: EventStreamPosition;

      beforeEach(async () => {
        streamId = newEventStreamId();
        streamBeginning = await pipe(streamId, Effect.flatMap(beginning), Effect.runPromise);

        result = await runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(appendEventsToStream([{ bar: 'baz' }, { bar: 'qux' }], streamBeginning))
          )
        );
      });

      describe('when collecting the events from the start of the stream', () => {
        let eventsRead: Chunk.Chunk<FooEvent>;

        beforeEach(async () => {
          eventsRead = await runPromiseWithEventStore(
            pipe(FooEventStore, Effect.flatMap(readStreamFromBeginning(streamId)))
          );
        });

        it('should read all of the events', () => {
          expect(toArraySafely(eventsRead)).toEqual([{ bar: 'baz' }, { bar: 'qux' }]);
        });
      });

      describe('and adding more events to the start of the stream', () => {
        it('should fail because the stream is not empty', async () => {
          await runPromiseWithEventStore(
            pipe(
              FooEventStore,
              Effect.flatMap(appendAndExpectConflict([{ bar: 'foo' }], streamBeginning))
            )
          );
        });
      });

      describe('and adding more events to the new end of the stream', () => {
        beforeEach(async () => {
          await runPromiseWithEventStore(
            pipe(FooEventStore, Effect.flatMap(appendEventsToStream([{ bar: 'foo' }], result)))
          );
        });

        describe('when collecting the events from the start of the stream', () => {
          it('should return all the events that have been appended to the stream', async () => {
            expect(
              toArraySafely(
                await runPromiseWithEventStore(
                  pipe(FooEventStore, Effect.flatMap(readStreamFromBeginning(streamId)))
                )
              )
            ).toEqual([{ bar: 'baz' }, { bar: 'qux' }, { bar: 'foo' }]);
          });
        });

        describe('when collecting the events from partway through the stream', () => {
          it('should return the requested event and those that follow to the end of the stream', async () => {
            expect(
              toArraySafely(
                await runPromiseWithEventStore(
                  pipe(FooEventStore, Effect.flatMap(readFromPosition(streamId, 1)))
                )
              )
            ).toEqual([{ bar: 'qux' }, { bar: 'foo' }]);
          });
        });

        describe('trying to add more events at the previous end of the stream', () => {
          it('should fail because the stream end has moved', () =>
            runPromiseWithEventStore(
              pipe(
                FooEventStore,
                Effect.flatMap(appendAndExpectConflict([{ bar: 'oh-oh' }], result))
              )
            ));
        });

        describe('appending events to the beginning of another empty stream', () => {
          let secondStreamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>;

          beforeEach(async () => {
            secondStreamId = newEventStreamId();
            const secondStreamBeginning = pipe(
              secondStreamId,
              Effect.flatMap(beginning),
              Effect.runSync
            );
            result = await runPromiseWithEventStore(
              pipe(
                FooEventStore,
                Effect.flatMap(
                  appendEventsToStream([{ bar: 'baz' }, { bar: 'qux' }], secondStreamBeginning)
                )
              )
            );
          });
        });
      });
    });

    describe('appending events to the wrong end of an empty stream', () => {
      let emptyStreamWrongEnd: EventStreamPosition;

      beforeEach(() => {
        const emptyStreamId = newEventStreamId();
        emptyStreamWrongEnd = pipe(
          emptyStreamId,
          Effect.flatMap(createWrongEndPosition),
          Effect.runSync
        );
      });

      it('should fail because the stream is empty', () =>
        runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(appendAndExpectConflict([{ bar: 'foo' }], emptyStreamWrongEnd))
          )
        ));
    });

    describe('collecting from a non-existent stream', () => {
      let nonExistentStreamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>;
      let result: Chunk.Chunk<FooEvent>;

      beforeEach(async () => {
        nonExistentStreamId = newEventStreamId();
        result = await runPromiseWithEventStore(
          pipe(FooEventStore, Effect.flatMap(readStreamFromBeginning(nonExistentStreamId)))
        );
      });

      it('should return no events', () => {
        expect(result).toHaveLength(0);
      });
    });

    describe('reading events immediately after writing to same stream', () => {
      let streamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>;
      let streamBeginning: EventStreamPosition;

      beforeEach(async () => {
        streamId = newEventStreamId();
        streamBeginning = await pipe(streamId, Effect.flatMap(beginning), Effect.runPromise);
      });

      it('should be able to read events immediately after writing them', async () => {
        // Write events to the stream
        await runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(
              appendEventsToStream(
                [{ bar: 'immediate-test-1' }, { bar: 'immediate-test-2' }],
                streamBeginning
              )
            )
          )
        );

        // Immediately try to read from the same stream (simulates session join after creation)
        const eventsRead = await runPromiseWithEventStore(
          pipe(FooEventStore, Effect.flatMap(readStreamFromBeginning(streamId)))
        );

        // Should be able to read the events we just wrote
        expect(toArraySafely(eventsRead)).toEqual([
          { bar: 'immediate-test-1' },
          { bar: 'immediate-test-2' },
        ]);
      });

      it('should be able to read historical events immediately after writing them', async () => {
        // Write events to the stream
        await runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(
              appendEventsToStream(
                [{ bar: 'historical-test-1' }, { bar: 'historical-test-2' }],
                streamBeginning
              )
            )
          )
        );

        // Immediately try to read using read (which returns only historical events)
        const eventsRead = await runPromiseWithEventStore(
          pipe(FooEventStore, Effect.flatMap(readStreamFromBeginning(streamId)))
        );

        // Should be able to read the events we just wrote
        expect(toArraySafely(eventsRead)).toEqual([
          { bar: 'historical-test-1' },
          { bar: 'historical-test-2' },
        ]);
      });
    });

    describe('subscription functionality', () => {
      let streamId: Effect.Effect<EventStreamId, ParseResult.ParseError, never>;
      let streamBeginning: EventStreamPosition;

      beforeEach(async () => {
        streamId = newEventStreamId();
        streamBeginning = await pipe(streamId, Effect.flatMap(beginning), Effect.runPromise);
      });

      it('should receive events written to a subscribed stream', async () => {
        const receivedEventsRef = Ref.unsafeMake(Chunk.empty<FooEvent>());

        // First write some initial events to the stream
        await runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(appendEventsToStream([{ bar: 'initial-event' }], streamBeginning))
          )
        );

        // Start subscription from the beginning (which includes the initial event)
        const subscriptionEffect = runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(subscribeFromBeginningAndTake(streamId, 3, receivedEventsRef))
          )
        );

        // Start the subscription
        const subscription = subscriptionEffect.catch(() => {
          // Handle subscription errors gracefully in tests
        });

        // Give subscription time to establish and receive initial event
        await pipe(100, Duration.millis, Effect.sleep, Effect.runPromise);

        // Write more events to trigger live streaming
        const nextPosition = await pipe(
          streamId,
          Effect.map((streamId) => ({ streamId, eventNumber: 1 })),
          Effect.runPromise
        );

        await runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(
              appendEventsToStream([{ bar: 'live-event-1' }, { bar: 'live-event-2' }], nextPosition)
            )
          )
        );

        // Wait for subscription to process events
        await Promise.race([
          subscription,
          pipe(1000, Duration.millis, Effect.sleep, Effect.runPromise),
        ]);

        // Verify events were received (historical + live)
        const receivedEvents = await pipe(
          receivedEventsRef,
          Ref.get,
          Effect.map(Chunk.toReadonlyArray),
          Effect.runPromise
        );
        expect(receivedEvents).toEqual([
          { bar: 'initial-event' },
          { bar: 'live-event-1' },
          { bar: 'live-event-2' },
        ]);
      });

      it('should handle multiple subscribers to the same stream', async () => {
        const subscriber1EventsRef = Ref.unsafeMake(Chunk.empty<FooEvent>());
        const subscriber2EventsRef = Ref.unsafeMake(Chunk.empty<FooEvent>());

        // Create first subscription
        const subscription1 = runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(subscribeFromBeginningAndTake(streamId, 1, subscriber1EventsRef))
          )
        ).catch(() => {});

        // Create second subscription
        const subscription2 = runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(subscribeFromBeginningAndTake(streamId, 1, subscriber2EventsRef))
          )
        ).catch(() => {});

        // Give subscriptions time to establish
        await pipe(50, Duration.millis, Effect.sleep, Effect.runPromise);

        // Write an event after subscriptions are established
        await runPromiseWithEventStore(
          pipe(
            FooEventStore,
            Effect.flatMap(
              appendEventsToStream([{ bar: 'multi-subscriber-event' }], streamBeginning)
            )
          )
        );

        // Wait for both subscriptions to complete
        await Promise.all([
          Promise.race([
            subscription1,
            pipe(1000, Duration.millis, Effect.sleep, Effect.runPromise),
          ]),
          Promise.race([
            subscription2,
            pipe(1000, Duration.millis, Effect.sleep, Effect.runPromise),
          ]),
        ]);

        // Both subscribers should receive the same event
        const subscriber1Events = await pipe(
          subscriber1EventsRef,
          Ref.get,
          Effect.map(Chunk.toReadonlyArray),
          Effect.runPromise
        );
        const subscriber2Events = await pipe(
          subscriber2EventsRef,
          Ref.get,
          Effect.map(Chunk.toReadonlyArray),
          Effect.runPromise
        );
        expect(subscriber1Events).toEqual([{ bar: 'multi-subscriber-event' }]);
        expect(subscriber2Events).toEqual([{ bar: 'multi-subscriber-event' }]);
      });

      it('should deliver every event appended after subscribe returns exactly once, even before the stream runs', async () => {
        const received = await runPromiseWithEventStore(
          pipe(streamId, Effect.flatMap(subscribeAppendInGapThenRun))
        );

        expect(received).toEqual([eventBeforeSubscribe, eventInGap, eventWhileRunning]);
      });

      it('should deliver every event appended after subscribeAll returns exactly once, even before the stream runs', async () => {
        const received = await runPromiseWithEventStore(
          pipe(streamId, Effect.flatMap(subscribeAllAppendInGapThenRun))
        );

        expect(received).toEqual([eventInGap, eventWhileRunning]);
      });

      it('should deliver each event once and in order when the stream runs straight after a burst of appends', async () => {
        const received = await runPromiseWithEventStore(
          pipe(streamId, Effect.flatMap(subscribeAppendBurstThenRunAtOnce))
        );

        expect(received).toEqual(burstEvents);
      });

      it('should deliver each event once and in order when a subscribeAll stream runs straight after a burst of appends', async () => {
        const received = await runPromiseWithEventStore(
          pipe(streamId, Effect.flatMap(subscribeAllAppendBurstThenRunAtOnce))
        );

        expect(received).toEqual(burstEvents);
      });

      it('should deliver each event exactly once to each subscriber sharing one store', async () => {
        const events = [{ bar: 'shared-store-event-1' }, { bar: 'shared-store-event-2' }];

        const [subscriber1Events, subscriber2Events] = await runPromiseWithEventStore(
          pipe(FooEventStore, Effect.flatMap(subscribeTwiceThenAppend(events, streamBeginning)))
        );

        expect(subscriber1Events).toEqual(events);
        expect(subscriber2Events).toEqual(events);
      });

      it('should keep delivering each event once to a subscriber after another on the same stream closes', async () => {
        const received = await runPromiseWithEventStore(
          pipe(
            streamId,
            Effect.flatMap(
              appendAroundOneOfTwoSubscribersClosing((eventstore, id) =>
                eventstore.subscribe({ streamId: id, eventNumber: 0 })
              )
            )
          )
        );

        expect(received).toEqual({
          receivedByClosing: [eventInGap],
          receivedByStaying: [eventInGap, eventWhileRunning],
        });
      });

      it('should keep delivering each event once to a subscribeAll subscriber after another closes', async () => {
        const received = await runPromiseWithEventStore(
          pipe(
            streamId,
            Effect.flatMap(
              appendAroundOneOfTwoSubscribersClosing((eventstore, id) =>
                Effect.map(eventstore.subscribeAll(), eventsOfStream(id))
              )
            )
          )
        );

        expect(received).toEqual({
          receivedByClosing: [eventInGap],
          receivedByStaying: [eventInGap, eventWhileRunning],
        });
      });

      it('should handle subscription to non-existent stream', async () => {
        const receivedEventsRef = Ref.unsafeMake(Chunk.empty<FooEvent>());

        // Subscribe to stream that doesn't exist
        const subscription = runPromiseWithEventStore(
          pipe(FooEventStore, Effect.flatMap(readAndTakeZeroEvents(streamId, receivedEventsRef)))
        ).catch(() => {});

        await Promise.race([
          subscription,
          pipe(500, Duration.millis, Effect.sleep, Effect.runPromise),
        ]);

        // Should receive no events
        const receivedEvents = await pipe(receivedEventsRef, Ref.get, Effect.runPromise);
        expect(receivedEvents).toHaveLength(0);
      });
    });

    /**
     * Test horizontal scaling with multiple EventStore instances
     * This simulates multiple application instances sharing the same data store
     */
    if (supportsHorizontalScaling) {
      describe('horizontal scaling with multiple instances', () => {
        it('should support cross-instance event propagation', async () => {
          const receivedEventsRef = Ref.unsafeMake(Chunk.empty<FooEvent>());
          const streamId = await pipe(newEventStreamId(), Effect.runPromise);

          // Create TWO separate EventStore instances (simulating different application instances)
          const writerInstance = makeEventStore();
          const subscriberInstance = makeEventStore();

          // Helper to run effects with different instances
          const runWithWriter = <A, E2>(effect: Effect.Effect<A, E2, FooEventStore>) =>
            pipe(
              effect,
              Effect.provide(writerInstance),
              (e) => e as Effect.Effect<A, E2 | E, never>,
              Effect.runPromise
            );

          const runWithSubscriber = <A, E2>(effect: Effect.Effect<A, E2, FooEventStore>) =>
            pipe(
              effect,
              Effect.provide(subscriberInstance),
              (e) => e as Effect.Effect<A, E2 | E, never>,
              Effect.runPromise
            );

          // FIRST: Write initial events using the writer instance
          await runWithWriter(
            pipe(
              FooEventStore,
              Effect.flatMap(
                writeEventsAtBeginning(streamId, [{ bar: 'event-1' }, { bar: 'event-2' }])
              )
            )
          );

          // SECOND: Subscribe from the beginning with subscriber instance
          // Should receive both historical events AND any new events
          const subscriberFiber = runWithSubscriber(
            pipe(
              FooEventStore,
              Effect.flatMap(subscribeAtPosition({ streamId, eventNumber: 0 }, receivedEventsRef)),
              Effect.scoped
            )
          ).catch(() => {});

          // Give subscription time to receive historical events
          await pipe(100, Duration.millis, Effect.sleep, Effect.runPromise);

          // THIRD: Write a new event with writer instance
          // This should be received by the active subscription on the subscriber instance
          await runWithWriter(
            pipe(
              FooEventStore,
              Effect.flatMap(
                appendEventsToStream([{ bar: 'event-3-live' }], { streamId, eventNumber: 2 })
              )
            )
          );

          // Wait for subscription to complete
          const receivedEvents = await pipe(
            receivedEventsRef,
            Ref.get,
            Effect.map(Chunk.toReadonlyArray),
            Effect.runPromise
          );
          await Promise.race([
            subscriberFiber,
            pipe(
              5000,
              Duration.millis,
              Effect.sleep,
              Effect.andThen(
                Effect.fail(
                  new Cause.TimeoutException(
                    `Subscription timed out. Received ${receivedEvents.length} events: ${JSON.stringify(receivedEvents)}`
                  )
                )
              ),
              Effect.runPromise
            ),
          ]);

          // Verify we received all events (2 historical + 1 live)
          const finalReceivedEvents = await pipe(
            receivedEventsRef,
            Ref.get,
            Effect.map(Chunk.toReadonlyArray),
            Effect.runPromise
          );
          expect(finalReceivedEvents).toHaveLength(3);
          expect(finalReceivedEvents[0]).toEqual({ bar: 'event-1' });
          expect(finalReceivedEvents[1]).toEqual({ bar: 'event-2' });
          expect(finalReceivedEvents[2]).toEqual({ bar: 'event-3-live' });
        });
      });
    }
  });
}
