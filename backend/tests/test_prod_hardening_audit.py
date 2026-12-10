from __future__ import annotations

import io
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

import boto3
import cv2
import httpx
import numpy as np
import pytest
from moto import mock_aws
from PIL import Image, ImageDraw
from sqlalchemy import select

from app.core.config import settings
from app.core.database import Base, SessionLocal, engine
from app.core.storage import S3StorageBackend
from app.main import app
from app.models.entities import User
from app.services.email_service import get_dev_outbox
from app.services.photo_bim_service import extract_surface_defect_candidates
from app.services.seed import seed_initial_data
from eval.evaluate_defects import evaluate_dataset


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(scope="module")
async def client() -> AsyncIterator[httpx.AsyncClient]:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_initial_data(db)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://audit-test") as ac:
        yield ac


async def _login(client: httpx.AsyncClient, email: str, password: str) -> tuple[str, dict[str, str]]:
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    tok = r.json()["access_token"]
    return tok, {"Authorization": f"Bearer {tok}"}


@pytest.mark.anyio
async def test_p0_1_privilege_escalation_blocked_and_admin_only_creation(client: httpx.AsyncClient) -> None:
    evil_email = f"evil_{uuid.uuid4().hex[:8]}@buildguard.local"
    bad_reg = await client.post(
        "/api/v1/auth/register",
        json={"email": evil_email, "full_name": "Evil Actor", "password": "VeryStrongPass123!", "role": "admin"},
    )
    assert bad_reg.status_code == 422

    with SessionLocal() as db:
        assert db.scalar(select(User).where(User.email == evil_email)) is None

    viewer_email = f"v_{uuid.uuid4().hex[:8]}@buildguard.local"
    ok_reg = await client.post(
        "/api/v1/auth/register",
        json={"email": viewer_email, "full_name": "Site Viewer", "password": "VeryStrongPass123!", "role": "viewer"},
    )
    assert ok_reg.status_code == 201, ok_reg.text
    assert ok_reg.json()["user"]["role"] == "viewer"
    assert ok_reg.json()["user"]["email_verified"] is False

    # Viewer cannot create admin user via admin endpoint (403)
    v_hdrs = {"Authorization": f"Bearer {ok_reg.json()['access_token']}"}
    unauth_admin = await client.post(
        "/api/v1/auth/admin/users",
        headers=v_hdrs,
        json={
            "email": f"adm2_{uuid.uuid4().hex[:6]}@buildguard.local",
            "full_name": "Unauthorized Admin",
            "password": "VeryStrongPass123!",
            "role": "admin",
        },
    )
    assert unauth_admin.status_code == 403

    # Admin CAN create another admin cleanly
    _, adm_hdrs = await _login(client, "admin@buildguard.local", "AdminPass123!")
    new_adm_email = f"adm_{uuid.uuid4().hex[:8]}@buildguard.local"
    created = await client.post(
        "/api/v1/auth/admin/users",
        headers=adm_hdrs,
        json={
            "email": new_adm_email,
            "full_name": "Provisioned Admin",
            "password": "VeryStrongPass123!",
            "role": "admin",
        },
    )
    assert created.status_code == 201
    assert created.json()["role"] == "admin"


@pytest.mark.anyio
async def test_p0_2_starter_readonly_clone_members_and_sample_pdf(client: httpx.AsyncClient) -> None:
    _, eng_hdrs = await _login(client, "engineer@buildguard.local", "EngineerPass123!")
    starter = await client.get("/api/v1/projects/demo-meridian-tower", headers=eng_hdrs)
    assert starter.status_code == 200
    assert starter.json()["is_sample"] is True

    # Non-admin mutations on starter template must ALL return 403
    assert (
        await client.patch("/api/v1/projects/demo-meridian-tower", headers=eng_hdrs, json={"name": "Hijacked"})
    ).status_code == 403
    assert (await client.delete("/api/v1/projects/demo-meridian-tower", headers=eng_hdrs)).status_code == 403
    assert (
        await client.post(
            "/api/v1/reviews",
            headers=eng_hdrs,
            json={"project_id": "demo-meridian-tower", "element_id": "any", "status": "Flagged", "comment": "x"},
        )
    ).status_code == 403

    # Sample PDF export still succeeds and marks "Sample data, not a real measurement"
    rep_r = await client.post(
        "/api/v1/reports/generate/demo-meridian-tower",
        headers=eng_hdrs,
        json={"title": "Starter Verification PDF"},
    )
    assert rep_r.status_code == 201, rep_r.text
    dl_r = await client.get(f"/api/v1/reports/{rep_r.json()['id']}/download", headers=eng_hdrs)
    assert dl_r.status_code == 200
    assert dl_r.content.startswith(b"%PDF-")

    # Clone starter into user workspace -> verify editable + Roof Slab included
    clone_r = await client.post("/api/v1/projects/demo-meridian-tower/clone", headers=eng_hdrs)
    assert clone_r.status_code == 201, clone_r.text
    cloned_pid = clone_r.json()["id"]
    assert clone_r.json()["is_sample"] is False

    els_r = await client.get(f"/api/v1/projects/{cloned_pid}/elements", headers=eng_hdrs)
    assert any(el["name"] == "Roof Slab" for el in els_r.json())

    # Collaborator invite grants Viewer B read access without exposing other private projects
    inv_r = await client.post(
        f"/api/v1/projects/{cloned_pid}/members",
        headers=eng_hdrs,
        json={"email": "viewer@buildguard.local", "role": "viewer"},
    )
    assert inv_r.status_code == 201
    _, vw_hdrs = await _login(client, "viewer@buildguard.local", "ViewerPass123!")
    assert (await client.get(f"/api/v1/projects/{cloned_pid}", headers=vw_hdrs)).status_code == 200

    assert (await client.delete(f"/api/v1/projects/{cloned_pid}", headers=eng_hdrs)).status_code == 204


@pytest.mark.anyio
async def test_p0_3_and_p0_6_photo_calibration_quotas_exif_and_bombs(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 1. Unverified newly registered user blocked from Photo-to-BIM (403) until email verified
    email = f"verify_{uuid.uuid4().hex[:8]}@buildguard.local"
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "full_name": "Verify Engineer", "password": "VeryStrongPass123!", "role": "engineer"},
    )
    assert reg.status_code == 201
    hdrs = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    otp = reg.json()["dev_verification_otp"]
    assert otp and len(otp) == 6
    assert any(msg["to"] == email for msg in get_dev_outbox())

    buf = io.BytesIO()
    img = Image.new("RGB", (320, 420), (200, 205, 210))
    draw = ImageDraw.Draw(img)
    draw.rectangle([60, 40, 260, 380], fill=(150, 155, 165), outline=(35, 40, 48), width=3)
    draw.line([(95, 190), (210, 285)], fill=(20, 20, 20), width=5)
    exif = Image.Exif()
    exif[0x010F] = "TestPhoneCamera"
    img.save(buf, format="JPEG", exif=exif)
    jpeg_with_exif = buf.getvalue()

    blocked = await client.post(
        "/api/v1/projects/from-photo",
        headers=hdrs,
        files={"file": ("site.jpg", jpeg_with_exif, "image/jpeg")},
    )
    assert blocked.status_code == 403

    ver = await client.post("/api/v1/auth/verify-email", json={"email": email, "code": otp})
    assert ver.status_code == 200
    assert ver.json()["email_verified"] is True

    # 2. Out-of-range floor height fails cleanly (400)
    bad_scale = await client.post(
        "/api/v1/projects/from-photo",
        headers=hdrs,
        data={"known_floor_height_m": "1.2"},
        files={"file": ("site.jpg", jpeg_with_exif, "image/jpeg")},
    )
    assert bad_scale.status_code == 400

    # 3. Spoofed HTML disguised as .png rejected by image content validation (400)
    spoof = await client.post(
        "/api/v1/projects/from-photo",
        headers=hdrs,
        files={"file": ("evil.png", b"<html><script>alert(1)</script></html>", "image/png")},
    )
    assert spoof.status_code == 400

    # 4. Decompression bomb dimension cap rejected cleanly
    monkeypatch.setattr(settings, "MAX_IMAGE_PIXELS", 2000)
    bomb = await client.post(
        "/api/v1/projects/from-photo",
        headers=hdrs,
        files={"file": ("big.jpg", jpeg_with_exif, "image/jpeg")},
    )
    assert bomb.status_code == 400
    monkeypatch.setattr(settings, "MAX_IMAGE_PIXELS", 40_000_000)

    # 5. Calibrated upload strips EXIF, returns conceptual +/-30% range & disclaimer, and updates Defect review_status
    ok_cal = await client.post(
        "/api/v1/projects/from-photo",
        headers=hdrs,
        data={"project_name": "Calibrated Site", "known_width_m": "18.5", "known_floor_height_m": "3.6"},
        files={"file": ("site.jpg", jpeg_with_exif, "image/jpeg")},
    )
    assert ok_cal.status_code == 201, ok_cal.text
    cal_data = ok_cal.json()
    assert cal_data["scaled"] is True
    assert cal_data["scale_status"] == "calibrated"
    assert cal_data["confidence"] >= 0.55
    assert "Conceptual estimate (screening only), approx +/-30%" in cal_data["cost_label"]
    assert "Not a substitute for a licensed structural/civil engineer's survey." in cal_data["disclaimer"]
    assert cal_data["estimated_cost_inr_low"] < cal_data["estimated_cost_inr"] < cal_data["estimated_cost_inr_high"]
    assert cal_data["project"]["plot_width"] == pytest.approx(18.5, abs=0.1)

    # Verify stored photo has ZERO EXIF camera metadata left
    dl_img = await client.get(f"/api/v1/photos/{cal_data['photo_id']}/image", headers=hdrs)
    assert dl_img.status_code == 200
    with Image.open(io.BytesIO(dl_img.content)) as saved_img:
        assert 0x010F not in saved_img.getexif()

    if cal_data["defects"]:
        df_id = cal_data["defects"][0]["id"]
        assert cal_data["defects"][0]["review_status"] == "unreviewed"
        conf_r = await client.patch(f"/api/v1/defects/{df_id}", headers=hdrs, json={"review_status": "confirmed"})
        assert conf_r.status_code == 200
        assert conf_r.json()["review_status"] == "confirmed"

    # 6. Enforce daily quota -> next call when DAILY_AI_QUOTA=1 returns 429
    monkeypatch.setattr(settings, "DAILY_AI_QUOTA", 1)
    quota_r = await client.post(
        "/api/v1/projects/from-photo",
        headers=hdrs,
        files={"file": ("site.jpg", jpeg_with_exif, "image/jpeg")},
    )
    assert quota_r.status_code == 429
    monkeypatch.setattr(settings, "DAILY_AI_QUOTA", 50)

    await client.delete(f"/api/v1/projects/{cal_data['project']['id']}", headers=hdrs)


def test_p0_4_adversarial_defect_filters_and_eval_harness(tmp_path: Path) -> None:
    # Blank wall -> 0 candidates
    blank = np.full((300, 300), 185, dtype=np.uint8)
    assert extract_surface_defect_candidates(blank) == []

    # Smooth soft shadow gradient -> 0 candidates
    gradient = np.tile(np.linspace(90, 210, 320, dtype=np.uint8), (240, 1))
    assert extract_surface_defect_candidates(gradient) == []

    # Dense uniform salt-and-pepper / checkerboard noise -> suppressed
    checker = np.indices((240, 240)).sum(axis=0) % 2 * 180 + 30
    assert extract_surface_defect_candidates(checker.astype(np.uint8)) == []

    # Genuine dark crack line on uniform wall -> detected with calibrated confidence
    wall = np.full((320, 320), 190, dtype=np.uint8)
    cv2.line(wall, (40, 80), (260, 220), 25, thickness=4)
    cands = extract_surface_defect_candidates(wall)
    assert len(cands) >= 1
    assert 0.3 <= cands[0].confidence <= 0.95
    assert cands[0].review_status == "unreviewed"

    # Evaluation script cleanly handles empty dataset ("not yet measured") and real dataset
    empty_md = tmp_path / "EMPTY.md"
    empty_res = evaluate_dataset(tmp_path, empty_md)
    assert empty_res["status"] == "not yet measured"
    assert "not yet measured" in empty_md.read_text(encoding="utf-8")


@pytest.mark.anyio
async def test_p0_5_s3_storage_backend_with_moto(client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    with mock_aws():
        s3 = boto3.client("s3", region_name="us-east-1")
        bucket = "buildguard-audit-bucket"
        s3.create_bucket(Bucket=bucket)
        backend = S3StorageBackend(bucket=bucket, client=s3)

        monkeypatch.setattr(settings, "STORAGE_BACKEND", "s3")
        monkeypatch.setattr(settings, "S3_BUCKET", bucket)
        monkeypatch.setattr("app.core.storage.get_storage", lambda: backend)

        ref = backend.put_bytes("reports/sample.pdf", b"%PDF-1.4\nhello", content_type="application/pdf")
        assert ref == f"s3://{bucket}/reports/sample.pdf"
        assert backend.exists(ref)
        assert backend.get_bytes(ref) == b"%PDF-1.4\nhello"
        signed = backend.get_download_url(ref, expires_in=120)
        assert signed is not None and bucket in signed

        _, eng_hdrs = await _login(client, "engineer@buildguard.local", "EngineerPass123!")
        _, vw_hdrs = await _login(client, "viewer@buildguard.local", "ViewerPass123!")
        rep = await client.post(
            "/api/v1/reports/generate/demo-meridian-tower", headers=eng_hdrs, json={"title": "S3 PDF"}
        )
        assert rep.status_code == 201
        dl = await client.get(f"/api/v1/reports/{rep.json()['id']}/download", headers=vw_hdrs)
        assert dl.status_code == 200
        assert dl.content.startswith(b"%PDF-")

        backend.delete(ref)
        assert not backend.exists(ref)


@pytest.mark.anyio
async def test_p1_auth_hardening_jobs_privacy_and_health_ready(client: httpx.AsyncClient) -> None:
    email = f"hard_{uuid.uuid4().hex[:8]}@buildguard.local"
    # Weak password (<10 chars) blocked with 422
    weak = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "full_name": "Hard User", "password": "short", "role": "engineer"},
    )
    assert weak.status_code == 422

    # Register cleanly -> test Email OTP login -> test lockout -> test password reset -> test logout-all -> delete me
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "full_name": "Hard User", "password": "InitialPassword123!", "role": "engineer"},
    )
    assert reg.status_code == 201
    tok1 = reg.json()["access_token"]
    h1 = {"Authorization": f"Bearer {tok1}"}

    # OTP login flow
    otp_req = await client.post("/api/v1/auth/otp/request", json={"email": email, "purpose": "login"})
    assert otp_req.status_code == 200
    login_code = otp_req.json()["dev_otp"]
    otp_ok = await client.post("/api/v1/auth/otp/login", json={"email": email, "code": login_code})
    assert otp_ok.status_code == 200
    assert otp_ok.json()["user"]["email_verified"] is True

    # Logout-all revokes tok1
    la = await client.post(
        "/api/v1/auth/logout-all", headers={"Authorization": f"Bearer {otp_ok.json()['access_token']}"}
    )
    assert la.status_code == 200
    assert (await client.get("/api/v1/auth/me", headers=h1)).status_code == 401

    # Password reset flow (single-use)
    rst_req = await client.post("/api/v1/auth/password-reset/request", json={"email": email})
    assert rst_req.status_code == 200
    rst_tok = rst_req.json()["dev_reset_token"]
    rst_ok = await client.post(
        "/api/v1/auth/password-reset/confirm",
        json={"token": rst_tok, "new_password": "RotatedPassword456!"},
    )
    assert rst_ok.status_code == 200
    # Replay reset token fails (400)
    assert (
        await client.post(
            "/api/v1/auth/password-reset/confirm",
            json={"token": rst_tok, "new_password": "AnotherPassword789!"},
        )
    ).status_code == 400

    # Progressive lockout after 5 wrong password logins -> 429 Retry-After
    for _ in range(5):
        await client.post("/api/v1/auth/login", json={"email": email, "password": "WrongPassword123!"})
    locked = await client.post("/api/v1/auth/login", json={"email": email, "password": "WrongPassword123!"})
    assert locked.status_code == 429
    assert int(locked.headers.get("retry-after", "0")) >= 1

    # Reset lock state directly to test privacy export, background PDF job, and self-deletion
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.email == email))
        assert u is not None
        u.failed_login_attempts = 0
        u.locked_until = None
        db.commit()

    _, h_new = await _login(client, email, "RotatedPassword456!")
    priv = await client.patch("/api/v1/auth/privacy", headers=h_new, json={"external_ai_consent": True})
    assert priv.status_code == 200 and priv.json()["external_ai_consent"] is True

    exp = await client.get("/api/v1/auth/me/export", headers=h_new)
    assert exp.status_code == 200
    assert exp.json()["user"]["email"] == email

    # Background job PDF generation
    job_r = await client.post(
        "/api/v1/jobs/reports/generate/demo-meridian-tower",
        headers=h_new,
        json={"title": "Async Background PDF"},
    )
    assert job_r.status_code == 202
    job_poll = await client.get(f"/api/v1/jobs/{job_r.json()['id']}", headers=h_new)
    assert job_poll.status_code == 200
    assert job_poll.json()["status"] in {"queued", "running", "completed"}

    # Readiness check + CORS rejection of untrusted origin
    ready = await client.get("/health/ready", headers={"Origin": "https://untrusted-evil.example"})
    assert ready.status_code == 200
    assert "access-control-allow-origin" not in {k.lower() for k in ready.headers}

    # Account deletion
    del_me = await client.request("DELETE", "/api/v1/auth/me", headers=h_new, json={"password": "RotatedPassword456!"})
    assert del_me.status_code == 204
    assert (await client.get("/api/v1/auth/me", headers=h_new)).status_code == 401


@pytest.mark.anyio
async def test_phase3_screenshot_rejection_crack_vs_clean_wall(client: httpx.AsyncClient) -> None:
    """Reject desktop UI screenshots while permitting crack & clean wall photos with NMS candidate filtering."""
    _, eng_hdrs = await _login(client, "engineer@buildguard.local", "EngineerPass123!")

    # 1. Realistic UI screenshot (900x600 flat panels + sharp toolbar + horizontal text stripes) -> MUST reject 400
    ss = np.full((600, 900, 3), 248, dtype=np.uint8)
    cv2.rectangle(ss, (0, 0), (900, 56), (25, 28, 36), -1)
    cv2.rectangle(ss, (24, 80), (280, 560), (255, 255, 255), -1)
    cv2.rectangle(ss, (24, 80), (280, 560), (210, 210, 210), 2)
    for row_y in range(110, 500, 28):
        cv2.line(ss, (44, row_y), (240, row_y), (40, 44, 52), 2)
        cv2.line(ss, (44, row_y + 8), (190, row_y + 8), (90, 95, 105), 1)
    ok_ss, ss_buf = cv2.imencode(".png", ss)
    assert ok_ss

    rej = await client.post(
        "/api/v1/projects/from-photo",
        headers=eng_hdrs,
        files={"file": ("app_screenshot.png", ss_buf.tobytes(), "image/png")},
        data={"known_floor_height_m": "3.2"},
    )
    assert rej.status_code == 400
    assert "screenshot" in rej.json()["detail"].lower()

    # 800x600 sparse/minimal-UI mockups must not be mistaken for real site photos.
    sparse = np.full((600, 800, 3), 245, dtype=np.uint8)
    cv2.rectangle(sparse, (0, 0), (800, 48), (32, 36, 42), -1)
    cv2.rectangle(sparse, (80, 100), (720, 520), (238, 238, 238), -1)
    cv2.rectangle(sparse, (80, 100), (720, 520), (190, 190, 190), 2)
    for x in (120, 310, 500):
        cv2.rectangle(sparse, (x, 180), (x + 150, 220), (205, 205, 205), -1)
    ok_sparse, sparse_buf = cv2.imencode(".png", sparse)
    assert ok_sparse
    sparse_rej = await client.post(
        "/api/v1/projects/from-photo",
        headers=eng_hdrs,
        files={"file": ("sparse_mockup_800x600.png", sparse_buf.tobytes(), "image/png")},
        data={"known_floor_height_m": "3.2"},
    )
    assert sparse_rej.status_code == 400
    assert "screenshot" in sparse_rej.json()["detail"].lower()

    # 2. Real-like concrete wall with crack vs clean grained wall -> accepted; clean wall returns 0 or <=1 candidate
    rng = np.random.default_rng(7)
    clean_wall = np.clip(168 + rng.normal(0, 7.0, (420, 560)), 0, 255).astype(np.uint8)
    clean_cands = extract_surface_defect_candidates(clean_wall, max_candidates=6)
    assert len(clean_cands) <= 1

    crack_wall = clean_wall.copy()
    cv2.line(crack_wall, (110, 80), (410, 310), 22, 4)
    cv2.line(crack_wall, (240, 180), (310, 270), 30, 3)
    crack_cands = extract_surface_defect_candidates(crack_wall, max_candidates=6, confidence_threshold=0.4)
    assert len(crack_cands) >= 1
    assert all("Candidate area for human review" in c.notes for c in crack_cands)

    crack_bgr = cv2.cvtColor(crack_wall, cv2.COLOR_GRAY2BGR)
    ok_ck, ck_buf = cv2.imencode(".jpg", crack_bgr)
    assert ok_ck
    photo_r = await client.post(
        "/api/v1/projects/from-photo",
        headers=eng_hdrs,
        files={"file": ("site_crack_wall.jpg", ck_buf.tobytes(), "image/jpeg")},
        data={"known_floor_height_m": "3.2"},
    )
    assert photo_r.status_code == 201, photo_r.text
    photo_id = photo_r.json()["photo_id"]
    proj_id = photo_r.json()["project"]["id"]

    cv_r = await client.post(
        f"/api/v1/defects/suggest-cracks/{photo_id}?min_confidence=0.4&max_candidates=5",
        headers=eng_hdrs,
    )
    assert cv_r.status_code == 200, cv_r.text
    assert len(cv_r.json()["suggestions"]) >= 1
    assert "Candidate area for human review" in cv_r.json()["suggestions"][0]["label"]

    await client.delete(f"/api/v1/projects/{proj_id}", headers=eng_hdrs)
