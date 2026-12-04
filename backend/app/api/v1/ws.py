from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.core.ws import ws_hub

router = APIRouter(tags=["WebSocket"])


@router.websocket("/ws/jobs/{job_id}")
async def job_progress_ws(websocket: WebSocket, job_id: str) -> None:
    await ws_hub.connect(job_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_hub.disconnect(job_id, websocket)
