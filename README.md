# IB Equity-Pitch Practice

A real-time investment-banking pitch simulation. An analyst speaks or types with a LiveKit client avatar, uses a fictional case sheet, and receives a visual debrief score at the end.

## Demo

[Watch the demo (v2, about 3 minutes)](demo/pitchroom-demo-v2.mp4): the admin settings, an aggressive client cutting in mid-pitch, and the instant debrief score card.

## Architecture

- **React + Vite** provides the responsive practice interface.
- **FastAPI** creates short-lived LiveKit session tokens and serves scenario data.
- **LiveKit Agent** powers the client avatar, speech recognition, and text transcript.
- **AWS Bedrock (Claude Haiku)** is the client's language model. **Deepgram** handles speech-to-text and text-to-speech.

All company names, securities, prices, and financial figures in the scenario are fictional training material.

## Setup

Use Python 3.11 or newer, then install the backend packages:

```powershell
py -3.11 -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

On macOS / Linux:

```bash
python3 -m venv venv
venv/bin/pip install -r requirements.txt
```

The launcher expects the environment at `venv\` (not `.venv\`).

Install the React application packages:

```powershell
cd frontend
npm install
cd ..
```

Copy `.env.example` to `.env.local` and enter your AWS credentials (with Bedrock access to Claude Haiku in your region) and your Deepgram key. Set `BEDROCK_MODEL` and `AWS_REGION` to choose the model. The included LiveKit values target local development.

```powershell
Copy-Item .env.example .env.local
```

## Run locally

Start Docker Desktop, then run this single command from the project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

The launcher uses your existing `venv`, starts LiveKit in Docker, verifies your LiveKit, AWS Bedrock, and Deepgram credentials, then starts the voice agent, FastAPI, and Vite in the background. The app is then available at `http://127.0.0.1:5173`.

To check credentials on their own at any time:

```powershell
.\venv\Scripts\python.exe check_setup.py
```

### Troubleshooting

- **"Port 7880 is already used by the Docker container …"**: another project's LiveKit server is running with different keys. Stop it (`docker stop <name>`) and run `start.ps1` again.
- **"Port 8000/5173 … is already in use"**: another app (often another project's dev server) holds the port. Stop it first.
- **"AWS credentials/Bedrock access failed"**: check the AWS keys in `.env.local` and that model access is enabled in the Bedrock console for `AWS_REGION`.
- **"Deepgram rejected DEEPGRAM_API_KEY"**: the key is invalid or revoked. Create a new one and update `.env.local`.
- **Client avatar never speaks**: check `.runtime\agent.err.log`. Provider errors are also shown in the transcript as a system message.

To stop the local services, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\stop.ps1
```

### macOS / Linux

```bash
./start.sh   # LiveKit in Docker, credential check, agent, API and Vite
./stop.sh
```

Logs are written to `.runtime/`.

## Admin: client difficulty

Open `http://127.0.0.1:5173/admin` to set how the client behaves in the next session:

- **Difficulty**: Supportive, Standard, Tough or Aggressive (blunt and combative, but never abusive).
- **Interruptions**: Off, Occasional (about 45 words or 18 s) or Frequent (about 22 words or 9 s). The client cuts in while the analyst is still speaking. This uses LiveKit's `user_turn_limit` and only applies to microphone speech.
- **Read the debrief aloud**: off by default, so the score card appears within seconds.

Settings are saved to `settings.json` and copied into each session's token when it starts. Set `ADMIN_PASSWORD` in `.env.local` to require a password for saving. The active mode is shown as a badge in the practice room.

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
- Choose **End & get debrief** to get the scorecard within seconds. By default it is shown silently rather than read aloud (see Admin).
- Trainers can make the client tougher or have it interrupt from `/admin`. The active mode shows as a badge in the top bar.

## Project files

```text
app.py                 FastAPI token/session API
agent.py               LiveKit client avatar
knowledge_ib.py        Fictional roleplay and scoring rubric
check_setup.py         Credential preflight check (LiveKit, AWS Bedrock, Deepgram)
start.ps1 / stop.ps1   Windows launcher and shutdown
start.sh / stop.sh     macOS / Linux launcher and shutdown
frontend/              React + Vite interface (practice room and /admin page)
demo/                  Demo video
requirements.txt       Python dependencies
```
