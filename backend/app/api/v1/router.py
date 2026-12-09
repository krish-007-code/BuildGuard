from fastapi import APIRouter

from app.api.v1 import (
    ai,
    alignment,
    auth,
    build_designs,
    defects,
    deviations,
    jobs,
    models,
    projects,
    reports,
    reviews,
    scans,
    settings,
    ws,
)

api_v1_router = APIRouter(prefix="/api/v1")
api_v1_router.include_router(auth.router)
api_v1_router.include_router(projects.router)
api_v1_router.include_router(models.router)
api_v1_router.include_router(scans.router)
api_v1_router.include_router(alignment.router)
api_v1_router.include_router(deviations.router)
api_v1_router.include_router(reviews.router)
api_v1_router.include_router(reports.router)
api_v1_router.include_router(defects.router)
api_v1_router.include_router(ai.router)
api_v1_router.include_router(build_designs.router)
api_v1_router.include_router(settings.router)
api_v1_router.include_router(jobs.router)
api_v1_router.include_router(ws.router)
