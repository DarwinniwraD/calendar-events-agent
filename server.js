const http = require('http');
const { randomUUID } = require('crypto');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const meetings = [];

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function parseRequestBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';

    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) {
        req.socket.destroy();
        reject(new Error('Payload too large'));
      }
    });

    req.on('end', () => {
      if (!data) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function normalizeMeetingInput(payload) {
  return {
    location: payload.location.trim(),
    participant: payload.participant.trim(),
    time: new Date(payload.time).toISOString(),
    theme: payload.theme.trim()
  };
}

function validateMeetingInput(payload) {
  const requiredFields = ['location', 'participant', 'time', 'theme'];

  for (const field of requiredFields) {
    if (!(field in payload)) {
      return `Missing required field: ${field}`;
    }

    if (typeof payload[field] !== 'string' || payload[field].trim() === '') {
      return `Field must be a non-empty string: ${field}`;
    }
  }

  const timeValue = new Date(payload.time);
  if (Number.isNaN(timeValue.getTime())) {
    return 'Field "time" must be a valid ISO-8601 date-time string';
  }

  return null;
}

function validateMeetingPatch(payload) {
  const allowedFields = ['location', 'participant', 'time', 'theme'];
  const keys = Object.keys(payload);

  if (keys.length === 0) {
    return 'Request body must include at least one updatable field';
  }

  for (const key of keys) {
    if (!allowedFields.includes(key)) {
      return `Unsupported field in update payload: ${key}`;
    }

    if (typeof payload[key] !== 'string' || payload[key].trim() === '') {
      return `Field must be a non-empty string: ${key}`;
    }

    if (key === 'time') {
      const timeValue = new Date(payload.time);
      if (Number.isNaN(timeValue.getTime())) {
        return 'Field "time" must be a valid ISO-8601 date-time string';
      }
    }
  }

  return null;
}

function findMeetingIndexById(id) {
  return meetings.findIndex((meeting) => meeting.id === id);
}

function buildLlmMessages(userRequest, timezone) {
  return [
    {
      role: 'system',
      content: [
        {
          type: 'text',
          text: [
            'You extract calendar meeting data from user requests.',
            'Return JSON only with keys: location, participant, time, theme.',
            'Rules:',
            '- time must be an ISO-8601 datetime string',
            '- participant should be a person name or email from request',
            '- do not include markdown or extra keys',
            `- resolve relative time using timezone: ${timezone}`
          ].join('\n')
        }
      ]
    },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: userRequest
        }
      ]
    }
  ];
}

function extractJsonObject(rawText) {
  if (typeof rawText !== 'string' || rawText.trim() === '') {
    throw new Error('LLM returned empty content');
  }

  const text = rawText.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1] : text;

  try {
    return JSON.parse(candidate);
  } catch {
    const objectMatch = candidate.match(/\{[\s\S]*\}/);
    if (!objectMatch) {
      throw new Error('LLM output is not valid JSON');
    }

    try {
      return JSON.parse(objectMatch[0]);
    } catch {
      throw new Error('LLM output is not valid JSON');
    }
  }
}

function parseLlmMeetingPayload(rawText) {
  const parsed = extractJsonObject(rawText);
  const validationError = validateMeetingInput(parsed);

  if (validationError) {
    throw new Error(`LLM output validation failed: ${validationError}`);
  }

  return normalizeMeetingInput(parsed);
}

function getChatCompletionText(result) {
  const text = result?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') {
    throw new Error('LLM response did not include message content');
  }

  return text;
}

async function extractMeetingWithLlm(userRequest, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const apiKey = options.apiKey || process.env.OPENAI_API_KEY;
  const baseUrl = options.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = options.model || process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const timezone = options.timezone || process.env.AGENT_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not configured');
  }

  if (typeof userRequest !== 'string' || userRequest.trim() === '') {
    throw new Error('Field must be a non-empty string: request');
  }

  const response = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: buildLlmMessages(userRequest.trim(), timezone)
    })
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`LLM API request failed (${response.status}): ${errorBody}`);
  }

  const result = await response.json();
  const content = getChatCompletionText(result);
  return parseLlmMeetingPayload(content);
}

function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const { pathname } = url;

    try {
      if (req.method === 'POST' && pathname === '/v1.0/meeting/create') {
        const payload = await parseRequestBody(req);
        const validationError = validateMeetingInput(payload);

        if (validationError) {
          sendJson(res, 400, { error: validationError });
          return;
        }

        const meeting = {
          id: randomUUID(),
          ...normalizeMeetingInput(payload),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };

        meetings.push(meeting);
        sendJson(res, 201, {
          message: 'Meeting created successfully',
          meeting
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/v1.0/meeting/create-from-text') {
        const payload = await parseRequestBody(req);

        if (typeof payload.request !== 'string' || payload.request.trim() === '') {
          sendJson(res, 400, { error: 'Field must be a non-empty string: request' });
          return;
        }

        const meetingInput = await extractMeetingWithLlm(payload.request);
        const meeting = {
          id: randomUUID(),
          ...meetingInput,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          source: 'llm'
        };

        meetings.push(meeting);
        sendJson(res, 201, {
          message: 'Meeting created successfully from text',
          meeting
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/v1.0/meeting/list') {
        sendJson(res, 200, {
          count: meetings.length,
          meetings
        });
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/v1.0/meeting/')) {
        const id = pathname.split('/').pop();
        const meeting = meetings.find((item) => item.id === id);

        if (!meeting) {
          sendJson(res, 404, { error: 'Meeting not found' });
          return;
        }

        sendJson(res, 200, { meeting });
        return;
      }

      if (req.method === 'PUT' && pathname.startsWith('/v1.0/meeting/update/')) {
        const id = pathname.split('/').pop();
        const index = findMeetingIndexById(id);

        if (index === -1) {
          sendJson(res, 404, { error: 'Meeting not found' });
          return;
        }

        const payload = await parseRequestBody(req);
        const validationError = validateMeetingPatch(payload);

        if (validationError) {
          sendJson(res, 400, { error: validationError });
          return;
        }

        const updatedMeeting = { ...meetings[index] };

        if (payload.location) {
          updatedMeeting.location = payload.location.trim();
        }
        if (payload.participant) {
          updatedMeeting.participant = payload.participant.trim();
        }
        if (payload.theme) {
          updatedMeeting.theme = payload.theme.trim();
        }
        if (payload.time) {
          updatedMeeting.time = new Date(payload.time).toISOString();
        }

        updatedMeeting.updatedAt = new Date().toISOString();
        meetings[index] = updatedMeeting;

        sendJson(res, 200, {
          message: 'Meeting updated successfully',
          meeting: updatedMeeting
        });
        return;
      }

      if (req.method === 'DELETE' && pathname.startsWith('/v1.0/meeting/delete/')) {
        const id = pathname.split('/').pop();
        const index = findMeetingIndexById(id);

        if (index === -1) {
          sendJson(res, 404, { error: 'Meeting not found' });
          return;
        }

        const [deletedMeeting] = meetings.splice(index, 1);
        sendJson(res, 200, {
          message: 'Meeting deleted successfully',
          meeting: deletedMeeting
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          status: 'ok',
          llmConfigured: Boolean(process.env.OPENAI_API_KEY)
        });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      let statusCode = 500;
      const message = error.message || 'Internal server error';

      if (message.includes('Invalid JSON body') || message.includes('Payload too large') || message.includes('Field must')) {
        statusCode = 400;
      }
      if (message.includes('OPENAI_API_KEY is not configured')) {
        statusCode = 503;
      }
      if (message.includes('LLM output validation failed') || message.includes('LLM output is not valid JSON')) {
        statusCode = 502;
      }

      sendJson(res, statusCode, { error: message });
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`Calendar events agent running on http://${HOST}:${PORT}`);
  });
}

module.exports = {
  createServer,
  meetings,
  validateMeetingInput,
  validateMeetingPatch,
  normalizeMeetingInput,
  buildLlmMessages,
  parseLlmMeetingPayload,
  extractMeetingWithLlm
};
