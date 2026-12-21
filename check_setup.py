"""Preflight check: verify every credential the app needs before starting it.

Run directly (``python check_setup.py``) or via start.ps1. Exits non-zero and
explains what to fix when LiveKit, AWS Bedrock, or Deepgram reject the configuration.
Secrets are never printed.
"""

from __future__ import annotations

import asyncio
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent
load_dotenv(ROOT_DIR / ".env.local")

REQUIRED = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "DEEPGRAM_API_KEY"]


def http_status(url: str, auth_header: str) -> tuple[int | None, str]:
    request = urllib.request.Request(url, headers={"Authorization": auth_header, "User-Agent": "setup-check"})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return response.status, ""
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(300).decode(errors="replace")
    except Exception as exc:  # network errors, DNS, TLS
        return None, f"{type(exc).__name__}: {exc}"


async def check_livekit() -> str | None:
    from livekit import api

    url = os.environ["LIVEKIT_URL"].replace("wss://", "https://").replace("ws://", "http://")
    last_error: Exception | None = None
    for _ in range(20):  # the server may still be starting
        client = api.LiveKitAPI(url, os.environ["LIVEKIT_API_KEY"], os.environ["LIVEKIT_API_SECRET"])
        try:
            await client.room.list_rooms(api.ListRoomsRequest())
            return None
        except Exception as exc:
            last_error = exc
            if "401" in str(exc):
                return (
                    f"LiveKit at {os.environ['LIVEKIT_URL']} rejected LIVEKIT_API_KEY/LIVEKIT_API_SECRET (401). "
                    "Another LiveKit server may be using that port; run 'docker ps' to check."
                )
        finally:
            await client.aclose()
        await asyncio.sleep(0.5)
    return f"Could not reach LiveKit at {os.environ['LIVEKIT_URL']}: {last_error}"


def check_bedrock() -> str | None:
    try:
        import boto3
        region = os.getenv("AWS_REGION", "us-east-1")
        boto3.client("sts", region_name=region).get_caller_identity()
        boto3.client("bedrock", region_name=region).list_foundation_models(byProvider="Anthropic")
    except Exception as exc:
        return f"AWS credentials/Bedrock access failed: {exc}"
    return None


def check_deepgram() -> str | None:
    status, body = http_status("https://api.deepgram.com/v1/projects", f"Token {os.environ['DEEPGRAM_API_KEY']}")
    if status == 200:
        return None
    if status in (401, 403):
        return "Deepgram rejected DEEPGRAM_API_KEY. Create a new key at https://console.deepgram.com."
    return f"Could not verify DEEPGRAM_API_KEY (status {status}): {body[:200]}"


def main() -> int:
    missing = [name for name in REQUIRED if not os.getenv(name)]
    if missing:
        print(f"Missing in .env.local: {', '.join(missing)}")
        return 1

    problems = [
        problem
        for problem in (asyncio.run(check_livekit()), check_bedrock(), check_deepgram())
        if problem
    ]
    for problem in problems:
        print(f"- {problem}")
    if not problems:
        print("LiveKit, AWS Bedrock and Deepgram credentials are valid.")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
