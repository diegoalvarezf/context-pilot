import { defineConfig } from "vitest/config";

// The integration tests build real git repositories and mine them: on a busy Windows machine that takes longer
// than the 5 s default, so they failed at random when the whole suite ran.
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
