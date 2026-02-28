const test = require('node:test');
const assert = require('node:assert/strict');
const {
  meetings,
  validateMeetingInput,
  validateMeetingPatch,
  normalizeMeetingInput,
  buildLlmMessages,
  parseLlmMeetingPayload
} = require('./server');

test('validateMeetingInput requires all fields', () => {
  const error = validateMeetingInput({
    location: 'Room A',
    participant: 'alex@example.com',
    time: '2026-03-01T15:00:00Z'
  });

  assert.equal(error, 'Missing required field: theme');
});

test('validateMeetingInput validates time format', () => {
  const error = validateMeetingInput({
    location: 'Room A',
    participant: 'alex@example.com',
    time: 'not-a-date',
    theme: 'Sprint Planning'
  });

  assert.equal(error, 'Field "time" must be a valid ISO-8601 date-time string');
});

test('validateMeetingPatch rejects unsupported fields', () => {
  const error = validateMeetingPatch({ owner: 'alex@example.com' });
  assert.equal(error, 'Unsupported field in update payload: owner');
});

test('normalizeMeetingInput trims strings and normalizes date', () => {
  const normalized = normalizeMeetingInput({
    location: '  Room B  ',
    participant: '  sam@example.com ',
    time: '2026-03-01T15:00:00+08:00',
    theme: '  Weekly sync '
  });

  assert.deepEqual(normalized, {
    location: 'Room B',
    participant: 'sam@example.com',
    time: '2026-03-01T07:00:00.000Z',
    theme: 'Weekly sync'
  });
});

test('buildLlmMessages includes timezone and user text', () => {
  const messages = buildLlmMessages('Meet Alex tomorrow at 10 in room 5', 'Asia/Shanghai');
  assert.equal(messages.length, 2);
  assert.match(messages[0].content[0].text, /Asia\/Shanghai/);
  assert.equal(messages[1].content[0].text, 'Meet Alex tomorrow at 10 in room 5');
});

test('parseLlmMeetingPayload parses valid JSON response', () => {
  const payload = parseLlmMeetingPayload('{"location":"Room 5","participant":"alex@example.com","time":"2026-03-02T10:00:00+08:00","theme":"Roadmap"}');
  assert.equal(payload.location, 'Room 5');
  assert.equal(payload.participant, 'alex@example.com');
  assert.equal(payload.theme, 'Roadmap');
  assert.equal(payload.time, '2026-03-02T02:00:00.000Z');
});

test('parseLlmMeetingPayload rejects malformed output', () => {
  assert.throws(() => parseLlmMeetingPayload('not-json'), /LLM output is not valid JSON/);
});

test('meetings store is mutable for runtime usage', () => {
  meetings.length = 0;
  meetings.push({ id: 'm1' });
  assert.equal(meetings.length, 1);
  meetings.length = 0;
});
