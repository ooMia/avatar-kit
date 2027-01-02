// Web Audio API (W3C REC 2021-06-17), AudioWorkletProcessor.process / currentFrame, 2027-01-02 조회.
// https://www.w3.org/TR/2021/REC-webaudio-20210617/#AudioWorkletProcessor
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('the output meter keeps PCM intact and reports the first and last nonzero frame across channels', () => {
  const events = [];
  let Meter;
  const scope = {
    AudioWorkletProcessor: class { port = { postMessage: ({ edge, frame }) => events.push([edge, frame]) }; },
    registerProcessor: (name, processor) => { if (name === 'output-meter') Meter = processor; },
    currentFrame: 1000,
  };
  runInNewContext(readFileSync(new URL('../../src/audio/output-meter.js', import.meta.url), 'utf8'), scope);
  const meter = new Meter();
  const silent = [0, 0, 0, 0];
  const feed = (left, right) => {
    const output = [new Float32Array(4), new Float32Array(4)];
    assert.equal(meter.process([[left, right]], [output]), true);
    assert.deepEqual(output.map(ch => [...ch]), [left, right]);
    scope.currentFrame += 4;
  };
  feed(silent, silent);
  feed([0, 0, 1, 0], [0, -1, 0, 0]);
  feed([0, 1, 0, 0], [0, 0, 1, 0]);
  feed(silent, silent);
  meter.port.onmessage();
  assert.deepEqual(events, [['first', 1005], ['last', 1010]]);
  assert.equal(meter.process([[]], [[]]), false);
  new Meter().port.onmessage();
  assert.deepEqual(events.at(-1), ['last', null]);
});
