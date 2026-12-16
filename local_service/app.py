from __future__ import annotations

import base64
import binascii
import io
import json
import os
import secrets
import threading
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault("HF_HOME", str(PROJECT_ROOT / ".model-cache" / "huggingface"))
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

from fastapi import Body, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError

from .detector import DetectorNotReady, LocalFacadeDetector
from .photo_check import photo_problem
from .renderer import FacadeRenderer, RendererError, RendererNotReady, SurfaceJob, measure

MAX_UPLOAD_BYTES = 12 * 1024 * 1024
DIST_DIR = PROJECT_ROOT / "dist"
detector = LocalFacadeDetector()
renderer = FacadeRenderer()
gpu_lock = threading.Lock()  # detection and generation take turns on the one GPU

app = FastAPI(
    title="Facade Planner Local Service",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


# Set ACCESS_CODE before sharing the app outside this computer. The browser then asks for it:
# any user name, with the code as the password.
ACCESS_CODE = os.environ.get("ACCESS_CODE", "")


@app.middleware("http")
async def require_access_code(request: Request, call_next):
    if ACCESS_CODE:
        try:
            scheme, _, value = request.headers.get("authorization", "").partition(" ")
            password = base64.b64decode(value).partition(b":")[2] if scheme.lower() == "basic" else b""
        except (binascii.Error, ValueError):
            password = b""
        if not secrets.compare_digest(password, ACCESS_CODE.encode()):
            return Response("An access code is needed.", status_code=401, headers={"WWW-Authenticate": 'Basic realm="Facade Planner", charset="UTF-8"'})
    return await call_next(request)


@app.get("/api/health")
def health() -> dict:
    return detector.readiness() | {"generation": renderer.readiness()}


async def read_photo(image: UploadFile) -> Image.Image:
    if image.content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(status_code=415, detail="Use a JPG, PNG, or WebP image.")

    payload = await image.read(MAX_UPLOAD_BYTES + 1)
    await image.close()
    if len(payload) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Image must be 12 MB or smaller.")

    try:
        source = Image.open(io.BytesIO(payload))
        source.load()
        return ImageOps.exif_transpose(source).convert("RGB")
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(status_code=400, detail="The selected file is not a readable image.") from exc


def run_detection(source: Image.Image) -> tuple[list[dict], dict]:
    with gpu_lock:
        renderer.release_gpu()
        return detector.detect(source)


def run_generation(source: Image.Image, jobs: list[SurfaceJob], surfaces: list[SurfaceJob], seed: int) -> bytes:
    with gpu_lock:
        detector.release_gpu()
        picture = renderer.render(source, jobs, surfaces, seed)
    buffer = io.BytesIO()
    picture.save(buffer, "JPEG", quality=93)
    return buffer.getvalue()


def read_polygons(value: list) -> list[list[tuple[float, float]]]:
    return [[(float(x), float(y)) for x, y in points] for points in value if len(points) >= 3]


def parse_design(design: str | dict) -> tuple[list[SurfaceJob], list[SurfaceJob], int]:
    """Returns (surfaces to refinish, every mapped surface, seed)."""
    try:
        data = json.loads(design) if isinstance(design, str) else design
        surfaces, jobs = [], []
        for item in data["surfaces"]:
            finish = item.get("finish") or {}
            color = str(finish.get("color", "#cccccc"))
            if len(color) != 7 or color[0] != "#":
                raise ValueError("color")
            int(color[1:], 16)
            surface = SurfaceJob(
                id=str(item["id"])[:80],
                label=str(item["label"])[:80],
                finish=str(finish.get("name", ""))[:80],
                finish_label=str(finish.get("label", ""))[:80],
                color=color,
                polygons=read_polygons(item["polygons"]),
                detected_polygons=read_polygons(item.get("detected_polygons") or []),
                mask=base64.b64decode(item["mask"], validate=True) if item.get("mask") else None,
            )
            surfaces.append(surface)
            if item.get("apply") and finish:
                jobs.append(surface)
        return jobs, surfaces, int(data.get("seed", 7)) % 2**32
    except (KeyError, TypeError, ValueError, AttributeError, binascii.Error) as exc:
        raise HTTPException(status_code=400, detail="The design data is not valid.") from exc


@app.post("/api/measure")
def measure_surfaces(design: dict = Body(...)) -> dict:
    _, surfaces, _ = parse_design(design)
    try:
        width, height = int(design["width"]), int(design["height"])
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="The picture size is missing.") from exc
    if not (16 <= width <= 20000 and 16 <= height <= 20000):
        raise HTTPException(status_code=400, detail="The picture size is not valid.")
    return {"surfaces": measure(surfaces, (width, height))}


@app.post("/api/render")
async def render(image: UploadFile = File(...), design: str = Form(...)) -> Response:
    source = await read_photo(image)
    jobs, surfaces, seed = parse_design(design)
    if not jobs:
        raise HTTPException(status_code=422, detail="Choose a finish for at least one surface first.")
    try:
        picture = await run_in_threadpool(run_generation, source, jobs, surfaces, seed)
    except RendererNotReady as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except RendererError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return Response(picture, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.post("/api/detect")
async def detect(image: UploadFile = File(...)) -> dict:
    source = await read_photo(image)
    problem = await run_in_threadpool(photo_problem, source)
    if problem:
        raise HTTPException(status_code=422, detail={"photo_problem": problem})

    try:
        regions, scale = await run_in_threadpool(run_detection, source)
    except DetectorNotReady as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except RuntimeError as exc:
        if "out of memory" in str(exc).lower():
            raise HTTPException(
                status_code=507,
                detail="The GPU ran out of memory. Close other GPU applications and try again.",
            ) from exc
        raise

    if not regions:
        raise HTTPException(
            status_code=422,
            detail="No facade surfaces were found. Try a clearer, front-facing exterior photo.",
        )
    return {
        "regions": regions,
        "scale": scale,
        "image": {"width": source.width, "height": source.height},
        "model": "SAM 3.1",
        "storage": "memory-only",
    }


@app.get("/")
def index() -> FileResponse:
    return FileResponse(DIST_DIR / "index.html")


app.mount("/", StaticFiles(directory=DIST_DIR), name="site")
