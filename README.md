# Calendar Events Agent

Node.js API agent for managing calendar meetings, with optional LLM integration.

## Run

```bash
npm start
```

Defaults to `http://127.0.0.1:3000` and supports `HOST` / `PORT` environment variables.

## LLM Setup

Set these variables to enable natural-language meeting creation:

```bash
export OPENAI_API_KEY="your_api_key"
export OPENAI_MODEL="gpt-4o-mini"          # optional
export OPENAI_BASE_URL="https://api.openai.com/v1"  # optional
export AGENT_TIMEZONE="Asia/Shanghai"       # optional
```

## API Endpoints

- `POST /v1.0/meeting/create`
- `POST /v1.0/meeting/create-from-text` (LLM)
- `GET /v1.0/meeting/list`
- `GET /v1.0/meeting/:id`
- `PUT /v1.0/meeting/update/:id`
- `DELETE /v1.0/meeting/delete/:id`
- `GET /health`

## Create Meeting (Structured)

`POST /v1.0/meeting/create`

Request body:

```json
{
  "location": "Conference Room A",
  "participant": "alex@example.com",
  "time": "2026-03-01T15:00:00Z",
  "theme": "Sprint Planning"
}
```

Response: `201 Created`

## Create Meeting (Natural Language via LLM)

`POST /v1.0/meeting/create-from-text`

Request body:

```json
{
  "request": "Set up a roadmap meeting with Alex in Room 5 tomorrow at 10am"
}
```

Response: `201 Created`

## Update Meeting

`PUT /v1.0/meeting/update/:id`

Request body accepts one or more fields:

```json
{
  "time": "2026-03-01T16:00:00Z",
  "theme": "Roadmap Review"
}
```

Response: `200 OK`

## Quick cURL Example

```bash
curl -X POST http://127.0.0.1:3000/v1.0/meeting/create-from-text \
  -H "Content-Type: application/json" \
  -d '{"request":"Book a sync with sam@example.com at HQ Room 2 on 2026-03-02 10:30 about quarterly roadmap"}'
```

## Run Tests

```bash
npm test
```
