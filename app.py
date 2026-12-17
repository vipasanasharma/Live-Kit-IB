"""FastAPI backend for the IB pitch-practice React application."""

from __future__ import annotations

import importlib
import os
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from livekit import api as lk_api

ROOT_DIR = Path(__file__).resolve().parent

load_dotenv(ROOT_DIR / ".env.local")
load_dotenv(ROOT_DIR / ".env")
KNOWLEDGE_MODULE = os.getenv("KNOWLEDGE_MODULE", "knowledge_ib")
LIVEKIT_URL = os.getenv("LIVEKIT_URL", "")
LIVEKIT_API_KEY = os.getenv("LIVEKIT_API_KEY", "")
LIVEKIT_API_SECRET = os.getenv("LIVEKIT_API_SECRET", "")


def load_scenario() -> dict[str, Any]:
    """Load and validate the configured roleplay cartridge."""
    scenario = importlib.import_module(KNOWLEDGE_MODULE).MISSION_CONTEXT
    if scenario.get("scenario_type") != "ib_client_roleplay":
        raise RuntimeError(
            f"{KNOWLEDGE_MODULE} must define an ib_client_roleplay scenario."
        )
    return scenario


def public_scenario(scenario: dict[str, Any]) -> dict[str, Any]:
    """Return the case material intentionally available to the analyst."""
    return {
        "avatar": scenario["avatar"],
        "stockCase": scenario["stock_case"],
        "openingLine": scenario["training"]["opening_line"],
    }


def create_session() -> dict[str, Any]:
    """Create a one-hour LiveKit join token for a new practice room."""
    missing = [
        name
        for name, value in {
            "LIVEKIT_URL": LIVEKIT_URL,
            "LIVEKIT_API_KEY": LIVEKIT_API_KEY,
            "LIVEKIT_API_SECRET": LIVEKIT_API_SECRET,
        }.items()
        if not value
    ]
    if missing:
        raise HTTPException(
            status_code=500,
            detail=f"Missing server configuration: {', '.join(missing)}.",
        )

    room_name = f"ib-sim-{uuid.uuid4().hex[:10]}"
    identity = f"analyst-{uuid.uuid4().hex[:6]}"
    token = (
        lk_api.AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET)
        .with_identity(identity)
        .with_name("Analyst")
        .with_grants(
            lk_api.VideoGrants(
                room_join=True,
                room=room_name,
                can_publish=True,
                can_subscribe=True,
                can_publish_data=True,
            )
        )
        .with_ttl(timedelta(hours=1))
        .to_jwt()
    )
    return {"roomName": room_name, "token": token, "livekitUrl": LIVEKIT_URL}


app = FastAPI(title="IB Pitch Practice API", version="1.0.0")

cors_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/session")
def session() -> dict[str, Any]:
    try:
        scenario = load_scenario()
    except (ImportError, AttributeError, RuntimeError) as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return {**create_session(), "scenario": public_scenario(scenario)}


frontend_dist = ROOT_DIR / "frontend" / "dist"
if frontend_dist.exists():
    app.mount("/assets", StaticFiles(directory=frontend_dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def serve_react_app(path: str) -> FileResponse:
        requested_file = frontend_dist / path
        if path and requested_file.is_file():
            return FileResponse(requested_file)
        return FileResponse(frontend_dist / "index.html")
