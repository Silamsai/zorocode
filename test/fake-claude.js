'use strict';

const http = require('node:http');

/**
 * A stand-in for the Claude API that streams `claude.reply`. It records the
 * requests and accepts only the key "test-key". With `claude.hang` it stops
 * after the first piece of text, as if the model was still writing.
 */
module.exports = async function startFakeClaude() {
  const claude = { url: '', reply: ['Hello'], hang: false, requests: [] };
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (request.headers.authorization !== 'Bearer test-key') {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid key' } }));
      return;
    }
    claude.requests.push({ path: request.url, beta: request.headers['anthropic-beta'], body: JSON.parse(body) });
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', {
      message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'fake', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } },
    });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    for (const text of claude.reply) {
      send('content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
      if (claude.hang) return;
    }
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
    send('message_stop', {});
    response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  claude.url = `http://127.0.0.1:${server.address().port}`;
  return claude;
};
