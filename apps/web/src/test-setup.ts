// jsdom cannot play media: elements behave as if the browser played and paused them at once.
// Tests that need more (a refusal, a check of the calls) spy on these.
Object.defineProperties(HTMLMediaElement.prototype, {
  play: {
    configurable: true,
    writable: true,
    value: () => Promise.resolve(),
  },
  pause: { configurable: true, writable: true, value: () => undefined },
  load: { configurable: true, writable: true, value: () => undefined },
});
