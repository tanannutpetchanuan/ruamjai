import json
import logging
from logging.handlers import RotatingFileHandler
import math
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import aiohttp
from aiohttp import web
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
ROSTER_FILE = DATA_DIR / "roster.json"

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[
        logging.StreamHandler(sys.stdout),
        RotatingFileHandler(
            BASE_DIR / "web.log", maxBytes=1024 * 1024, backupCount=1, encoding="utf-8"
        ),
    ],
)
log = logging.getLogger("kusol-web")

DISCORD_TOKEN = os.getenv("DISCORD_TOKEN", "").strip()
DISCORD_CHANNEL_ID = os.getenv("DISCORD_CHANNEL_ID", "1574313351373266955").strip()
DISCORD_WEBHOOK_URL = os.getenv("DISCORD_WEBHOOK_URL", "").strip()
PORT = int(os.getenv("PORT", "8080"))
COOLDOWN_SECONDS = 10.0
_last_shift_ts: dict[str, float] = {}

DEFAULT_ROSTER = [
    {
        "name": "ศูนย์วิทยุกุศลราชบุรี",
        "onDuty": False,
        "note": "",
        "updatedAt": "",
    }
]


def load_roster() -> list[dict]:
    if not ROSTER_FILE.exists():
        return list(DEFAULT_ROSTER)
    try:
        data = json.loads(ROSTER_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) and data else list(DEFAULT_ROSTER)
    except Exception:
        return list(DEFAULT_ROSTER)


def save_roster(roster: list[dict]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    ROSTER_FILE.write_text(
        json.dumps(roster, ensure_ascii=False, indent=2), encoding="utf-8"
    )


async def send_discord_embed(
    session: aiohttp.ClientSession,
    *,
    title: str,
    description: str,
    color: int,
    webhook_url: str = "",
) -> tuple[bool, str]:
    embed = {
        "title": title,
        "description": description,
        "color": color,
        "footer": {"text": "มูลนิธิกุศลการรักษาร่วมใจ ราชบุรี"},
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }

    effective_webhook = webhook_url.strip() or DISCORD_WEBHOOK_URL
    if effective_webhook:
        async with session.post(effective_webhook, json={"embeds": [embed]}) as resp:
            if 200 <= resp.status < 300:
                return True, "webhook"
            body = await resp.text()
            return False, f"Webhook HTTP {resp.status}: {body[:200]}"

    if not DISCORD_TOKEN or DISCORD_TOKEN == "PASTE_YOUR_NEW_RESET_TOKEN_HERE":
        return False, "ยังไม่ได้ตั้งค่า DISCORD_WEBHOOK_URL หรือ DISCORD_TOKEN ในไฟล์ .env"

    if not DISCORD_CHANNEL_ID:
        return False, "ยังไม่ได้ตั้งค่า DISCORD_CHANNEL_ID ในไฟล์ .env"

    api_url = f"https://discord.com/api/v10/channels/{DISCORD_CHANNEL_ID}/messages"
    headers = {
        "Authorization": f"Bot {DISCORD_TOKEN}",
        "Content-Type": "application/json",
    }
    async with session.post(
        api_url, headers=headers, json={"embeds": [embed]}
    ) as resp:
        if 200 <= resp.status < 300:
            return True, "bot"
        body = await resp.text()
        return False, f"Discord API HTTP {resp.status}: {body[:200]}"


async def handle_index(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(BASE_DIR / "index.html")


async def handle_css(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(BASE_DIR / "styles.css")


async def handle_js(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(BASE_DIR / "app.js")


async def handle_logo(_request: web.Request) -> web.Response:
    logo_path = BASE_DIR / "assets" / "logo.png"
    if not logo_path.exists():
        return web.Response(status=404)
    return web.FileResponse(logo_path)


async def handle_get_state(_request: web.Request) -> web.Response:
    return web.json_response(
        {
            "roster": load_roster(),
            "channelId": DISCORD_CHANNEL_ID,
            "botConfigured": bool(
                DISCORD_WEBHOOK_URL
                or (
                    DISCORD_TOKEN
                    and DISCORD_TOKEN != "PASTE_YOUR_NEW_RESET_TOKEN_HERE"
                )
            ),
        }
    )


async def handle_post_shift(request: web.Request) -> web.Response:
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid JSON"}, status=400)

    name = str(payload.get("name", "")).strip()
    if not name:
        return web.json_response({"error": "กรุณาระบุชื่อผู้เข้าเวร"}, status=400)

    now_mono = time.monotonic()
    key = name.lower()
    elapsed = now_mono - _last_shift_ts.get(key, 0.0)
    if elapsed < COOLDOWN_SECONDS:
        remaining = max(1, math.ceil(COOLDOWN_SECONDS - elapsed))
        return web.json_response(
            {
                "error": f"กรุณารออีก {remaining} วินาทีก่อนกดอีกครั้ง",
                "retryAfter": remaining,
            },
            status=429,
        )
    _last_shift_ts[key] = now_mono

    note = str(payload.get("note", "")).strip()
    time_str = str(payload.get("timeStr", "")).strip()
    date_str = str(payload.get("dateStr", "")).strip()
    webhook_url = str(payload.get("webhookUrl", "")).strip()

    roster = load_roster()
    idx = next(
        (i for i, m in enumerate(roster) if m.get("name", "").lower() == name.lower()),
        -1,
    )
    currently_on = bool(roster[idx]["onDuty"]) if idx >= 0 else False
    next_on = not currently_on

    entry = {
        "name": name,
        "onDuty": next_on,
        "note": note if next_on else "",
        "updatedAt": time_str,
    }
    if idx >= 0:
        roster[idx] = entry
    else:
        roster.insert(0, entry)
    save_roster(roster)

    title = "🟢 แจ้งเตือนเข้าเวร" if next_on else "🔴 แจ้งเตือนออกเวร"
    status_text = "เข้าเวรอยู่" if next_on else "ออกเวรแล้ว"
    desc_lines = [
        f"**ผู้ปฏิบัติงาน:** {name}",
        f"**สถานะ:** {status_text}",
        f"**เวลา:** {time_str}" + (f" ({date_str})" if date_str else ""),
    ]
    if note:
        desc_lines.append(f"**หมายเหตุ:** {note}")

    session: aiohttp.ClientSession = request.app["http_session"]
    sent, info = await send_discord_embed(
        session,
        title=title,
        description="\n".join(desc_lines),
        color=0x22C55E if next_on else 0xEF4444,
        webhook_url=webhook_url,
    )
    if not sent:
        log.warning("Discord notify failed: %s", info)

    return web.json_response(
        {
            "onDuty": next_on,
            "roster": roster,
            "discordSent": sent,
            "discordInfo": info,
        }
    )


async def handle_test_notify(request: web.Request) -> web.Response:
    try:
        payload = await request.json()
    except Exception:
        payload = {}

    name = str(payload.get("name", "Developer")).strip() or "Developer"
    webhook_url = str(payload.get("webhookUrl", "")).strip()

    session: aiohttp.ClientSession = request.app["http_session"]
    sent, info = await send_discord_embed(
        session,
        title="🟡 ทดสอบการเชื่อมต่อแจ้งเตือน",
        description=(
            "ทดสอบส่งข้อความจากระบบเข้าเวร-ออกเวร\n"
            f"**ผู้ทดสอบ:** {name}\n"
            f"**ช่องเป้าหมาย:** `{DISCORD_CHANNEL_ID}`"
        ),
        color=0xFACC15,
        webhook_url=webhook_url,
    )
    if not sent:
        return web.json_response({"ok": False, "error": info}, status=400)
    return web.json_response({"ok": True, "via": info})


async def on_startup(app: web.Application) -> None:
    app["http_session"] = aiohttp.ClientSession(
        timeout=aiohttp.ClientTimeout(total=10)
    )
    log.info(
        "Web server ready on http://0.0.0.0:%d (Discord channel: %s)",
        PORT,
        DISCORD_CHANNEL_ID,
    )


async def on_cleanup(app: web.Application) -> None:
    session = app.get("http_session")
    if session:
        await session.close()


def create_app() -> web.Application:
    app = web.Application()
    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)

    app.router.add_get("/", handle_index)
    app.router.add_get("/styles.css", handle_css)
    app.router.add_get("/app.js", handle_js)
    app.router.add_get("/assets/logo.png", handle_logo)
    app.router.add_get("/api/state", handle_get_state)
    app.router.add_post("/api/shift", handle_post_shift)
    app.router.add_post("/api/test-notify", handle_test_notify)
    return app


if __name__ == "__main__":
    web.run_app(create_app(), host="0.0.0.0", port=PORT)
