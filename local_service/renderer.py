"""Turns mapped surfaces + chosen finishes into a photo-real picture via ComfyUI.

Every surface is generated on its own, from a close-up of the original photo, and
remembered. Changing one material therefore only redoes that surface. Everything
outside the masks is the original photo, so the building itself never changes.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

PROJECT_ROOT = Path(__file__).resolve().parents[1]
ENGINE_URL = os.environ.get("COMFY_URL", "http://127.0.0.1:8188").rstrip("/")
ENGINE_TEMP = Path(
    os.environ.get("COMFY_TEMP", PROJECT_ROOT.parent / "image-engine" / "work" / "temp")
)
MODEL = "flux-2-klein-4b-fp8.safetensors"
TEXT_ENCODER = "qwen_3_4b.safetensors"
VAE = "flux2-vae.safetensors"
CANVAS_SIDE = 2400
PASS_PIXELS = 1_200_000
REMEMBERED_LAYERS = 48
JOB_TIMEOUT_SECONDS = 300

# When outlines overlap, the earlier surface keeps the pixels: things standing in
# front or set into a wall must never be painted over by the wall finish.
PRIORITY = (
    "gate", "pillars", "railing", "windows-doors", "roof-edge", "parapet", "balcony", "boundary-wall",
)

SURFACE_TEXT = {
    "main-walls": "the exterior walls of the house",
    "windows-doors": "the window frames and the door panels",
    "railing": "the balcony railing",
    "balcony": "the solid parts of the balcony",
    "pillars": "the pillars",
    "parapet": "the parapet wall on the roof",
    "gate": "the front gate",
    "roof-edge": "the roof edge and fascia",
    "boundary-wall": "the boundary wall",
}
KEEP_TEXT = {
    "windows-doors": "Only the frames and solid door panels change. The glass, reflections, grilles and curtains stay exactly as in the photo.",
    "balcony": "Keep the railing and the windows behind it exactly as they are.",
    "gate": "Keep the same gate design, bars and openings.",
}
FINISH_TEXT = {
    "Mineral paint": "smooth, freshly painted matte exterior paint in {color}",
    "Slate cladding": "natural stacked slate stone cladding in one even tone of {color}, with thin irregular horizontal courses and no orange or rust stones",
    "Terracotta tiles": "rectangular terracotta facade tiles in {color}, with fine even grout lines",
    "Texture finish": "fine-grained sand texture plaster in {color}",
    "Metal panels": "satin powder-coated metal in {color}",
    "Metal railing": "slim horizontal powder-coated steel bars and a top rail in {color}",
    "Glass railing": "frameless clear glass panels with a slim stainless steel handrail",
    "Porcelain tiles": "large-format matte porcelain tiles in {color}, with thin straight joints",
}
COLOR_TEXT = {
    "Limestone Mist": "pale warm grey, soft off-white",
    "Charcoal Slate": "medium-dark warm brownish grey",
    "Burnt Terracotta": "burnt terracotta red-brown",
    "Sandstone Grain": "light beige sandstone",
    "Forest Bronze": "dark charcoal grey with a faint green undertone",
    "Cloud Concrete": "light concrete grey",
    "Matte Black": "matte black",
}


class RendererError(RuntimeError):
    pass


class RendererNotReady(RendererError):
    pass


@dataclass(frozen=True)
class SurfaceJob:
    id: str
    label: str
    finish: str
    finish_label: str
    color: str
    polygons: list[list[list[float]]]
    mask: bytes | None = None  # exact detected shape (PNG)
    detected_polygons: list[list[list[float]]] | None = None  # outline as detected, before any editing


def _api(path: str, payload: dict | None = None, timeout: float = 10) -> bytes:
    data = json.dumps(payload).encode() if payload is not None else None
    request = urllib.request.Request(
        ENGINE_URL + path, data=data, headers={"Content-Type": "application/json"}
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        raise RendererError(f"The image engine rejected the request: {exc.read()[:500]!r}") from exc
    except (urllib.error.URLError, OSError) as exc:
        raise RendererNotReady(
            "The image engine is not ready. If you just started the app, wait a few seconds and try again."
        ) from exc


def prompt_for(job: SurfaceJob) -> str:
    surface = SURFACE_TEXT.get(job.id, f"the {job.label.lower()}")
    color = COLOR_TEXT.get(job.finish_label, job.finish_label.lower())
    finish = FINISH_TEXT.get(job.finish, "{color} exterior finish").format(color=f"{color} ({job.color})")
    if job.id == "railing":
        change = f"Replace {surface} with {finish}. The wall, door and windows behind it stay visible and unchanged."
    else:
        change = f"Refinish {surface} with {finish}. The finish follows the existing surfaces and perspective."
    return " ".join(
        f"{change} {KEEP_TEXT.get(job.id, '')} Keep the same building shape, edges, shadows, daylight "
        "and camera angle. Realistic photograph.".split()
    )


def _fill(polygons: list[list[list[float]]], width: int, height: int) -> np.ndarray:
    mask = np.zeros((height, width), np.uint8)
    for polygon in polygons:
        points = np.array([[x * width / 1000, y * height / 1000] for x, y in polygon], np.float32)
        cv2.fillPoly(mask, [points.round().astype(np.int32)], 255)
    return mask


def _surface_mask(surface: SurfaceJob, width: int, height: int) -> np.ndarray:
    exact = None
    if surface.mask:
        exact = cv2.imdecode(np.frombuffer(surface.mask, np.uint8), cv2.IMREAD_GRAYSCALE)
    if exact is None:
        return _fill(surface.polygons, width, height)
    exact = (cv2.resize(exact, (width, height), interpolation=cv2.INTER_LINEAR) > 127).astype(np.uint8) * 255
    # Close pin-holes the detector leaves in otherwise solid surfaces.
    exact = cv2.morphologyEx(exact, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    if surface.detected_polygons and surface.detected_polygons != surface.polygons:
        # Apply only what the user changed, so untouched edges keep their exact shape.
        before, after = (_fill(p, width, height) for p in (surface.detected_polygons, surface.polygons))
        exact = (exact | (after & ~before)) & ~(before & ~after)
    return exact


# How far a pixel's hue may be from the finish and still be corrected, and how much of the
# natural hue variation is kept. Stone is generated with stray golden pieces, so it is evened out.
HUE_REACH = {"Slate cladding": (45, 0.3), "Metal panels": (24, 0.6)}


def match_color(before: np.ndarray, after: np.ndarray, mask: np.ndarray, color: str, finish_name: str = "") -> np.ndarray:
    """Nudge a generated finish to the catalogue colour, keeping its texture and shading.

    Only pixels that were really refinished are moved: glass, railings, grout and
    anything seen through a gate differ from the finish colour and are left alone.
    """
    rgb = np.array([[[int(color[i:i + 2], 16) for i in (1, 3, 5)]]], np.float32) / 255
    target = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)[0, 0]
    lab = cv2.cvtColor(after.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)
    old = cv2.cvtColor(before.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)
    refinished = (mask > 127) & (np.linalg.norm(lab - old, axis=2) > 8)
    if np.count_nonzero(refinished) < 200:
        return after
    pixels = lab[refinished]
    # The finish is the group of changed pixels whose hue is nearest to the target.
    distance = np.linalg.norm(pixels[:, 1:] - target[1:], axis=1)
    finish = pixels[distance <= np.percentile(distance, 60)]
    center = np.median(finish, axis=0)
    shift = target - center
    shift[1:] = np.clip(shift[1:], -30, 30)
    reach, variation = HUE_REACH.get(finish_name, (16, 0.8))
    # Lightness is compared with the sunlit part, so shaded walls stay shaded.
    shift[0] = np.clip(target[0] - np.percentile(finish[:, 0], 75), -12, 12)
    likeness = np.exp(-(np.linalg.norm(lab[..., 1:] - center[1:], axis=2) / reach) ** 2)
    move = np.broadcast_to(shift, lab.shape).copy()
    move[..., 1:] -= (1 - variation) * (lab[..., 1:] - center[1:])
    weight = likeness * cv2.GaussianBlur(mask, (0, 0), 1.2).astype(np.float32) / 255
    out = cv2.cvtColor((lab + move * weight[..., None]).astype(np.float32), cv2.COLOR_LAB2RGB)
    return (np.clip(out, 0, 1) * 255).round().astype(np.uint8)


def build_masks(all_surfaces: list[SurfaceJob], size: tuple[int, int]) -> dict[str, np.ndarray]:
    """Rasterise outlines (0-1000 units) so that no pixel belongs to two surfaces."""
    width, height = size
    rank = {name: index for index, name in enumerate(PRIORITY)}
    ordered = sorted(
        all_surfaces,
        # Regions added by hand come first: the user drew them on top on purpose.
        key=lambda s: rank.get(s.id, len(PRIORITY) if s.id == "main-walls" else -1),
    )
    reach = np.ones((2 * (max(size) // 220) + 1,) * 2, np.uint8)
    taken = np.zeros((height, width), np.uint8)
    masks: dict[str, np.ndarray] = {}
    for surface in ordered:
        mask = _surface_mask(surface, width, height)
        if surface.id in {"main-walls", "boundary-wall"}:
            # Fill the thin unpainted seam between a wall and the parts set into it.
            mask |= cv2.dilate(mask, reach) & cv2.dilate(taken, reach)
        mask[taken > 0] = 0
        taken |= mask
        if mask.any():
            masks[surface.id] = mask
    return masks


def measure(surfaces: list[SurfaceJob], size: tuple[int, int]) -> dict[str, dict[str, float]]:
    """Visible size of each surface: share of the picture area, and length as a share of its width."""
    scale = min(1.0, 1600 / max(size))
    width, height = (max(1, round(side * scale)) for side in size)
    result = {}
    for surface_id, mask in build_masks(surfaces, (width, height)).items():
        # Join railing bars, and pieces separated by a pillar stay separate.
        joined = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
        contours, _ = cv2.findContours(joined, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        sides = [max(cv2.minAreaRect(c)[1]) for c in contours]
        longest = max(sides, default=0)
        length = sum(side for side in sides if side > 0.06 * longest)
        result[surface_id] = {
            "share": round(np.count_nonzero(mask) / mask.size, 6),
            "length": round(float(length) / width, 5),
        }
    return result


@dataclass
class Layer:
    """One surface to generate: a close-up of the photo and the mask inside it."""
    job: SurfaceJob
    box: tuple[int, int, int, int]
    photo: Image.Image
    mask: np.ndarray
    key: str = ""


def close_up(job: SurfaceJob, canvas: Image.Image, mask: np.ndarray) -> Layer:
    rows, columns = np.flatnonzero(mask.any(axis=1)), np.flatnonzero(mask.any(axis=0))
    edges = []
    for lines, limit in ((columns, canvas.width), (rows, canvas.height)):
        low, high = int(lines[0]), int(lines[-1]) + 1
        margin = max(48, round((high - low) * 0.2), (448 - (high - low)) // 2)
        edges.append((max(0, low - margin), min(limit, high + margin)))
    (left, right), (top, bottom) = edges
    width, height = right - left, bottom - top
    scale = min(2.0, (PASS_PIXELS / (width * height)) ** 0.5)
    size = tuple(max(256, round(side * scale / 16) * 16) for side in (width, height))
    box = (left, top, right, bottom)
    return Layer(
        job, box,
        canvas.crop(box).resize(size, Image.Resampling.LANCZOS),
        cv2.resize(mask[top:bottom, left:right], size, interpolation=cv2.INTER_LINEAR),
    )


def build_workflow(folder: str, layers: list[Layer], seed: int) -> dict[str, Any]:
    """ComfyUI API graph: one FLUX.2 klein edit per surface, limited to that surface's mask."""
    graph: dict[str, Any] = {
        "model": {"class_type": "UNETLoader", "inputs": {"unet_name": MODEL, "weight_dtype": "default"}},
        "clip": {"class_type": "CLIPLoader", "inputs": {"clip_name": TEXT_ENCODER, "type": "flux2", "device": "default"}},
        "vae": {"class_type": "VAELoader", "inputs": {"vae_name": VAE}},
        "sampler": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "euler"}},
        "noise": {"class_type": "RandomNoise", "inputs": {"noise_seed": seed}},
    }
    for index, layer in enumerate(layers):
        k = f"s{index}_"
        width, height = layer.photo.size
        graph |= {
            k + "photo": {"class_type": "LoadImage", "inputs": {"image": f"{folder}/photo-{index}.png [temp]"}},
            k + "mask": {"class_type": "LoadImageMask", "inputs": {"image": f"{folder}/mask-{index}.png [temp]", "channel": "red"}},
            k + "text": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["clip", 0], "text": prompt_for(layer.job)}},
            k + "zero": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": [k + "text", 0]}},
            k + "latent": {"class_type": "VAEEncode", "inputs": {"pixels": [k + "photo", 0], "vae": ["vae", 0]}},
            k + "pos": {"class_type": "ReferenceLatent", "inputs": {"conditioning": [k + "text", 0], "latent": [k + "latent", 0]}},
            k + "neg": {"class_type": "ReferenceLatent", "inputs": {"conditioning": [k + "zero", 0], "latent": [k + "latent", 0]}},
            k + "guide": {"class_type": "CFGGuider", "inputs": {"model": ["model", 0], "positive": [k + "pos", 0], "negative": [k + "neg", 0], "cfg": 1.0}},
            k + "sigmas": {"class_type": "Flux2Scheduler", "inputs": {"steps": 4, "width": width, "height": height}},
            k + "grow": {"class_type": "GrowMask", "inputs": {"mask": [k + "mask", 0], "expand": 8, "tapered_corners": True}},
            k + "masked": {"class_type": "SetLatentNoiseMask", "inputs": {"samples": [k + "latent", 0], "mask": [k + "grow", 0]}},
            k + "run": {"class_type": "SamplerCustomAdvanced", "inputs": {"noise": ["noise", 0], "guider": [k + "guide", 0], "sampler": ["sampler", 0], "sigmas": [k + "sigmas", 0], "latent_image": [k + "masked", 0]}},
            k + "image": {"class_type": "VAEDecode", "inputs": {"samples": [k + "run", 0], "vae": ["vae", 0]}},
            k + "result": {"class_type": "PreviewImage", "inputs": {"images": [k + "image", 0]}},
        }
    return graph


def text_only(graph: dict[str, Any]) -> dict[str, Any]:
    """Just the text encoding. Run first, it is cached, so the large text model loads only once."""
    texts = [key for key in graph if key.endswith("_text")]
    return {key: graph[key] for key in ["clip", *texts]} | {
        f"{key}_hold": {"class_type": "PreviewAny", "inputs": {"source": [key, 0]}} for key in texts
    }


class FacadeRenderer:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._layers: OrderedDict[str, Image.Image] = OrderedDict()

    @staticmethod
    def release_gpu() -> None:
        """Ask the engine to unload its models so detection has room. Safe if it is not running."""
        try:
            _api("/free", {"unload_models": True, "free_memory": True}, timeout=5)
        except RendererError:
            pass

    def readiness(self) -> dict[str, Any]:
        try:
            info = json.loads(_api("/object_info/UNETLoader", timeout=3))
            models = info["UNETLoader"]["input"]["required"]["unet_name"]
            return {"engine": True, "model": MODEL in json.dumps(models)}
        except RendererError:
            return {"engine": False, "model": False}

    def render(self, photo: Image.Image, jobs: list[SurfaceJob], all_surfaces: list[SurfaceJob], seed: int) -> Image.Image:
        canvas = photo.copy()
        canvas.thumbnail((CANVAS_SIDE, CANVAS_SIDE), Image.Resampling.LANCZOS)
        masks = build_masks(all_surfaces, canvas.size)
        missing_area = [job.label for job in jobs if job.id not in masks]
        if missing_area:
            raise RendererError(f"No visible area is outlined for: {', '.join(missing_area)}. Check the outline on the Surface map step.")

        photo_hash = hashlib.sha1(canvas.tobytes()).hexdigest()
        layers = []
        for job in jobs:
            layer = close_up(job, canvas, masks[job.id])
            parts = (photo_hash, prompt_for(job), job.color, str(seed), str(layer.box), hashlib.sha1(layer.mask.tobytes()).hexdigest())
            layer.key = hashlib.sha1("|".join(parts).encode()).hexdigest()
            layers.append(layer)

        with self._lock:
            ready = {layer.key: self._layers[layer.key] for layer in layers if layer.key in self._layers}
            fresh = [layer for layer in layers if layer.key not in ready]
            if fresh:
                ready |= self._generate(fresh, seed)
            for layer in layers:
                self._layers[layer.key] = ready[layer.key]
                self._layers.move_to_end(layer.key)
            while len(self._layers) > REMEMBERED_LAYERS:
                self._layers.popitem(last=False)

        result = photo.copy()
        ratio_x, ratio_y = photo.width / canvas.width, photo.height / canvas.height
        for layer in layers:
            left, top, right, bottom = layer.box
            place = (round(left * ratio_x), round(top * ratio_y), round(right * ratio_x), round(bottom * ratio_y))
            size = (place[2] - place[0], place[3] - place[1])
            alpha = cv2.GaussianBlur(masks[layer.job.id][top:bottom, left:right], (0, 0), 1.0)
            result.paste(
                ready[layer.key].resize(size, Image.Resampling.LANCZOS), place[:2],
                Image.fromarray(alpha).resize(size, Image.Resampling.BICUBIC),
            )
        return result

    def _generate(self, layers: list[Layer], seed: int) -> dict[str, Image.Image]:
        folder = f"facade-{uuid.uuid4().hex}"
        job_dir = ENGINE_TEMP / folder
        outputs: list[Path] = []
        try:
            job_dir.mkdir(parents=True)
            for index, layer in enumerate(layers):
                layer.photo.save(job_dir / f"photo-{index}.png")
                soft = cv2.GaussianBlur(layer.mask, (0, 0), 1.2)
                Image.fromarray(soft).convert("RGB").save(job_dir / f"mask-{index}.png")
            graph = build_workflow(folder, layers, seed)
            self._wait(text_only(graph))
            entry = self._wait(graph)
            done = {}
            for index, layer in enumerate(layers):
                picture = self._picture(entry, f"s{index}_result", outputs)
                if layer.job.finish != "Glass railing":
                    picture = Image.fromarray(
                        match_color(np.array(layer.photo), np.array(picture), layer.mask, layer.job.color, layer.job.finish)
                    )
                done[layer.key] = picture
            return done
        finally:
            shutil.rmtree(job_dir, ignore_errors=True)
            for path in outputs:
                path.unlink(missing_ok=True)

    @staticmethod
    def _wait(graph: dict[str, Any]) -> dict[str, Any]:
        prompt_id = json.loads(_api("/prompt", {"prompt": graph}))["prompt_id"]
        deadline = time.monotonic() + JOB_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            entry = json.loads(_api(f"/history/{prompt_id}")).get(prompt_id)
            if entry:
                errors = [m[1].get("exception_message", "") for m in entry["status"]["messages"] if m[0] == "execution_error"]
                if errors:
                    raise RendererError(" ".join(errors).strip() or "The image engine stopped with an error.")
                return entry
            time.sleep(0.3)
        _api("/interrupt", {"prompt_id": prompt_id})
        raise RendererError("Image generation took too long and was stopped.")

    @staticmethod
    def _picture(entry: dict[str, Any], node: str, outputs: list[Path]) -> Image.Image:
        images = entry.get("outputs", {}).get(node, {}).get("images")
        if not images:
            raise RendererError("The image engine returned no picture.")
        path = ENGINE_TEMP / images[0]["subfolder"] / images[0]["filename"]
        outputs.append(path)
        with Image.open(path) as picture:
            return picture.convert("RGB")
