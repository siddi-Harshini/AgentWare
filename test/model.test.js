import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { OllamaPlanner, localEndpoint } from '../src/model.js';
import { parseCSV } from '../src/csv.js';
import { SCENARIOS } from '../src/fixtures.js';

test('only loopback inference origins are allowed', () => {
  for (const endpoint of ['https://cloud.example', 'http://192.168.0.1:11434', 'http://user:password@localhost:11434', 'http://localhost:11434/not-root', 'http://localhost:11434?proxy=true']) {
    assert.throws(() => localEndpoint(endpoint), /loopback origin/);
  }
  assert.equal(localEndpoint('http://127.0.0.1:11434'), 'http://127.0.0.1:11434');
});

test('Ollama request uses bounded structured output and no execution tools', async t => {
  let received;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received = JSON.parse(body);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ message: { content: JSON.stringify({ mapping: {}, reason: 'Test proposal only' }) }, eval_count: 50 }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const planner = new OllamaPlanner({ endpoint: `http://127.0.0.1:${server.address().port}`, model: 'test-model' });
  const result = await planner.propose(parseCSV(SCENARIOS.drift.csv), new AbortController().signal);
  assert.equal(result.reason, 'Test proposal only');
  assert.equal(received.stream, false);
  assert.equal(received.options.temperature, 0);
  assert.equal(received.options.num_predict, 450);
  assert.equal(received.format.additionalProperties, false);
  assert.equal(received.tools, undefined);
  assert.match(received.messages[0].content, /untrusted data/);
});
