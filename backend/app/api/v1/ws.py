from __future__ import annotations

import jwt
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status

from app.core.database import SessionLocal
from app.core.security import decode_access_token
from app.core.ws import ws_hub
from app.models.entities import User

router = APIRouter(tags=["WebSocket"])


def _extract_ws_token(websocket: WebSocket) -> tuple[str | None, str | None]:
    """Extract bearer JWT from Sec-WebSocket-Protocol subprotocols or Authorization header."""
    proto_hdr = websocket.headers.get("sec-websocket-protocol", "")
    if proto_hdr:
        parts = [p.strip() for p in proto_hdr.split(",") if p.strip()]
        if len(parts) >= 2 and parts[0] == "buildguard.jwt":
            return parts[1], "buildguard.jwt"
    auth_hdr = websocket.headers.get("authorization", "")
    if auth_hdr.lower().startswith("bearer "):
        return auth_hdr[7:].strip(), None
    return None, None


@router.websocket("/ws/jobs/{job_id}")
async def job_progress_ws(websocket: WebSocket, job_id: str) -> None:
    token, subprotocol = _extract_ws_token(websocket)
    if not token:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    try:
        claims = decode_access_token(token)
        user_id = claims.get("sub")
        if not isinstance(user_id, str) or not user_id:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
    except jwt.PyJWTError:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user is None or not user.is_active:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

    await ws_hub.connect(job_id, websocket, subprotocol=subprotocol)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_hub.disconnect(job_id, websocket)
