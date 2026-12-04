from __future__ import annotations

import asyncio
from collections import defaultdict
from typing import Any

from fastapi import WebSocket


class JobProgressHub:
    """Tracks WebSocket subscribers per job_id and broadcasts progress events."""

    def __init__(self) -> None:
        self._connections: dict[str, set[WebSocket]] = defaultdict(set)
        self._latest: dict[str, dict[str, Any]] = {}

    async def connect(self, job_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self._connections[job_id].add(websocket)
        if job_id in self._latest:
            await websocket.send_json(self._latest[job_id])

    def disconnect(self, job_id: str, websocket: WebSocket) -> None:
        conns = self._connections.get(job_id)
        if conns:
            conns.discard(websocket)
            if not conns:
                self._connections.pop(job_id, None)

    async def publish(self, job_id: str, payload: dict[str, Any]) -> None:
        self._latest[job_id] = payload
        conns = list(self._connections.get(job_id, ()))
        for ws in conns:
            try:
                await ws.send_json(payload)
            except Exception:
                self.disconnect(job_id, ws)

    def publish_sync(self, job_id: str, payload: dict[str, Any]) -> None:
        self._latest[job_id] = payload
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(self.publish(job_id, payload))
        except RuntimeError:
            pass


ws_hub = JobProgressHub()
