# IB Equity-Pitch Practice

A real-time investment-banking pitch simulation. An analyst speaks or types with a LiveKit client avatar, uses a fictional case sheet, and receives a visual debrief score at the end.

## Architecture

- **React + Vite** provides the responsive practice interface.
- **FastAPI** creates short-lived LiveKit session tokens and serves scenario data.
- **LiveKit Agent** powers the client avatar, speech recognition, and text transcript.

All company names, securities, prices, and financial figures in the scenario are fictional training material.

## Setup

Use Python 3.11 or newer, then install the backend packages:

```powershell
py -3.11 -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

The launcher expects the environment at `venv\` (not `.venv\`).

Install the React application packages:

```powershell
cd frontend
npm install
cd ..
```

Copy `.env.example` to `.env.local` and enter your Groq and Deepgram credentials. The included LiveKit values target local development.

```powershell
Copy-Item .env.example .env.local
```

## Run locally

Start Docker Desktop, then run this single command from the project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

The launcher uses your existing `venv`, starts LiveKit in Docker, verifies your LiveKit, Groq, and Deepgram credentials, then starts the voice agent, FastAPI, and Vite in the background. The app is then available at `http://127.0.0.1:5173`.

To check credentials on their own at any time:

```powershell
.\venv\Scripts\python.exe check_setup.py
```

### Troubleshooting

- **"Port 7880 is already used by the Docker container …"**: another project's LiveKit server is running with different keys. Stop it (`docker stop <name>`) and run `start.ps1` again.
- **"Port 8000/5173 … is already in use"**: another app (often another project's dev server) holds the port. Stop it first.
- **"Groq/Deepgram rejected … KEY"**: the key in `.env.local` is invalid or revoked. Create a new one and update `.env.local`.
- **Client avatar never speaks**: check `.runtime\agent.err.log`. Provider errors are also shown in the transcript as a system message.

To stop the local services, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\stop.ps1
```

## Production-style local build

Build the React app and FastAPI will serve it from the same origin:

```powershell
cd frontend
npm run build
cd ..
uvicorn app:app --port 8000
```

Then open `http://localhost:8000`.

## Core interactions

- Join with the microphone muted; click the microphone button or press `Space` to talk.
- Type a reply and press `Enter` or send it with the arrow button.
- Toggle the client voice, leave the session, or start a fresh room from the top bar.
- Expand **Case materials** only when you need the fictional stock information.
- Choose **End & get debrief** to mute the client audio and show a scorecard instead of presenting the debrief in the conversation.

## Project files

```text
app.py                 FastAPI token/session API
agent.py               LiveKit client avatar
knowledge_ib.py        Fictional roleplay and scoring rubric
check_setup.py         Credential preflight check (run by start.ps1)
start.ps1 / stop.ps1   Local launcher and shutdown
frontend/              React + Vite interface
requirements.txt       Python dependencies
```
