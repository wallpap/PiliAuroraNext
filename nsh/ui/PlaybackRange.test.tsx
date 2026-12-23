import { expect, test } from "nsh/test";
import { createPlaybackRange } from "./PlaybackRange";

test("range waits for seek acknowledgement, consumes EOF and resets on part changes or outside jumps", () => {
  const range = createPlaybackRange();
  const frame = (positionMs: number, generation = 1) => ({ generation, positionMs, durationMs: 60000,
    playing: positionMs < 60000, ended: positionMs >= 60000, ready: true, failed: false, source: "video", message: "" });
  const seeks: number[] = [];
  const jump = (ms: number) => seeks.push(ms);
  range.mark(frame(0));
  expect(range.finish(frame(999))).toBe(undefined);
  expect(range.finish(frame(5000))).toBe(0);
  range.observe(frame(5100), jump);
  expect(seeks).toEqual([]);
  range.observe(frame(10), jump);
  range.observe(frame(5100), jump);
  range.observe(frame(5200), jump);
  expect(seeks).toEqual([0]);
  range.observe(frame(100), jump);
  expect(range.observe(frame(60000), jump)).toBe(true);
  expect(seeks).toEqual([0, 0]);
  range.manual(200);
  expect(range.end()).toBe(5000);
  range.manual(6000);
  expect(range.end()).toBe(undefined);
  range.mark(frame(100));
  range.observe(frame(100, 2), jump);
  expect(range.start()).toBe(undefined);
});
