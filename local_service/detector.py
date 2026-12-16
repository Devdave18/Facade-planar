from __future__ import annotations

import base64
import threading
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np
import torch
from PIL import Image, ImageOps


@dataclass(frozen=True)
class SurfaceSpec:
    id: str
    label: str
    color: str
    prompts: tuple[str, ...]
    threshold: float
    min_area_ratio: float


SURFACES = (
    SurfaceSpec("main-walls", "Main walls", "#d79a4a", ("exterior wall",), 0.30, 0.004),
    SurfaceSpec("windows-doors", "Windows & doors", "#4d83a6", ("window", "exterior entrance door"), 0.30, 0.00035),
    SurfaceSpec("railing", "Balcony railing", "#c98a2b", ("balcony railing",), 0.50, 0.0005),
    SurfaceSpec("balcony", "Balcony", "#b96548", ("balcony",), 0.30, 0.0007),
    SurfaceSpec("pillars", "Pillars / columns", "#745e91", ("exterior building column",), 0.30, 0.0005),
    SurfaceSpec("parapet", "Parapet walls", "#597f69", ("roof parapet wall",), 0.29, 0.0007),
    SurfaceSpec("gate", "Front gate", "#2f6f73", ("front property gate",), 0.31, 0.0007),
    SurfaceSpec("roof-edge", "Roof edges / fascia", "#d06f62", ("roof fascia edge",), 0.27, 0.00025),
    SurfaceSpec("boundary-wall", "Boundary wall", "#8a785f", ("front boundary wall",), 0.31, 0.001),
)


# Parts that belong to the house itself; matches on neighbouring buildings are dropped.
HOUSE_PARTS = {"main-walls", "windows-doors", "railing", "balcony", "parapet", "roof-edge"}

# Below this score the user is asked to check the outline before it is painted.
REVIEW_SCORE = 0.50

# Usual sizes in feet, used to turn pixels into feet when nothing was measured.
DOOR_HEIGHT, DOOR_WIDTH, WINDOW_HEIGHT, GATE_HEIGHT, HOUSE_WIDTH = 7.0, 3.3, 4.5, 6.0, 35.0


class DetectorNotReady(RuntimeError):
    pass


class LocalFacadeDetector:
    """Loads SAM 3.1 once and keeps all uploaded image bytes in memory only."""

    def __init__(self) -> None:
        self._model: Any | None = None
        self._processor: Any | None = None
        self._load_lock = threading.Lock()
        self._inference_lock = threading.Lock()

    @property
    def loaded(self) -> bool:
        return self._processor is not None

    def readiness(self) -> dict[str, Any]:
        from huggingface_hub import get_token

        return {
            "model": "SAM 3.1",
            "loaded": self.loaded,
            "cuda": torch.cuda.is_available(),
            "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
            "model_access": bool(get_token()),
            "privacy": "localhost-memory-only",
        }

    def _load(self) -> None:
        if self.loaded:
            return
        if not torch.cuda.is_available():
            raise DetectorNotReady(
                "NVIDIA GPU is not ready. Install the recommended driver, reboot, and confirm nvidia-smi works."
            )

        with self._load_lock:
            if self.loaded:
                return
            from huggingface_hub import get_token
            from sam3.model.sam3_image_processor import Sam3Processor
            from sam3.model_builder import build_sam3_image_model, download_ckpt_from_hf

            if not get_token():
                raise DetectorNotReady(
                    "Model access is not configured. Accept the SAM 3.1 terms on Hugging Face, then run the local login command from README.md."
                )

            try:
                checkpoint = download_ckpt_from_hf(version="sam3.1")
            except Exception as exc:
                raise DetectorNotReady(
                    "SAM 3.1 checkpoint could not be downloaded. Confirm model access and the local Hugging Face login."
                ) from exc

            self._model = build_sam3_image_model(
                device="cuda",
                checkpoint_path=checkpoint,
                load_from_HF=False,
                eval_mode=True,
                enable_segmentation=True,
            )
            self._processor = Sam3Processor(
                self._model,
                device="cuda",
                confidence_threshold=0.30,
            )

    def release_gpu(self) -> None:
        """Hand GPU memory to the image engine; the next detection moves the model back."""
        with self._inference_lock:
            if self._model is not None:
                self._model.to("cpu")
                torch.cuda.empty_cache()

    @staticmethod
    def _encode_mask(mask: np.ndarray) -> str:
        ok, data = cv2.imencode(".png", mask.astype(np.uint8) * 255, [cv2.IMWRITE_PNG_BILEVEL, 1])
        return base64.b64encode(data).decode() if ok else ""

    @staticmethod
    def _solidify(mask: np.ndarray, others: np.ndarray) -> np.ndarray:
        """Remove specks and fill small holes, so a wall is one clean painted area."""
        limit = mask.size * 0.01
        clean = mask.copy()
        for fill, source in ((False, mask), (True, ~mask)):
            count, labels, stats, _ = cv2.connectedComponentsWithStats(source.astype(np.uint8), connectivity=4)
            small = np.flatnonzero(stats[:, cv2.CC_STAT_AREA] < (limit if fill else limit / 10))
            clean[np.isin(labels, small[small > 0])] = fill
        return clean & ~others

    def _instances(self, prompt: str, state: Any) -> tuple[list[np.ndarray], list[float]]:
        output = self._processor.set_text_prompt(prompt=prompt, state=state)
        masks = [np.squeeze(m).astype(bool) for m in output["masks"].detach().cpu().numpy()]
        return masks, output["scores"].detach().float().cpu().tolist()

    @staticmethod
    def _prepare_image(image: Image.Image, max_dimension: int = 2200) -> Image.Image:
        # Browsers honor phone-camera EXIF rotation automatically. Apply the same
        # transform before inference so returned mask coordinates use the exact
        # orientation and origin displayed by the browser.
        image = ImageOps.exif_transpose(image).convert("RGB")
        longest = max(image.size)
        if longest <= max_dimension:
            return image
        scale = max_dimension / longest
        size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
        return image.resize(size, Image.Resampling.LANCZOS)

    @staticmethod
    def _polygons_from_mask(mask: np.ndarray, min_area: float) -> list[list[list[int]]]:
        binary = (mask.astype(np.uint8) * 255)
        kernel = np.ones((3, 3), np.uint8)
        binary = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel, iterations=1)
        contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        height, width = binary.shape
        polygons: list[list[list[int]]] = []
        for contour in sorted(contours, key=cv2.contourArea, reverse=True):
            if cv2.contourArea(contour) < min_area:
                continue
            perimeter = cv2.arcLength(contour, True)
            simplified = cv2.approxPolyDP(contour, max(2.0, perimeter * 0.006), True)
            points = simplified.reshape(-1, 2)
            if len(points) < 3:
                continue
            polygon = [
                [round(float(x) / width * 1000), round(float(y) / height * 1000)]
                for x, y in points
            ]
            polygons.append(polygon)
            if len(polygons) >= 60:
                break
        return polygons

    @staticmethod
    def _box(mask: np.ndarray) -> tuple[int, int]:
        rows, columns = np.flatnonzero(mask.any(axis=1)), np.flatnonzero(mask.any(axis=0))
        if not len(rows):
            return 0, 0
        return int(columns[-1] - columns[0] + 1), int(rows[-1] - rows[0] + 1)

    @classmethod
    def _estimate_scale(
        cls,
        doors: list[tuple[np.ndarray, float]],
        windows: list[tuple[np.ndarray, float]],
        gate: np.ndarray,
        house: np.ndarray | None,
        width: int,
    ) -> dict[str, Any]:
        """How many feet the full picture width covers, from the best reference in view."""
        feet_per_pixel: list[float] = []
        for mask, score in doors:
            w, h = cls._box(mask)
            if score < 0.75 or w < 12 or np.count_nonzero(mask & gate) > 0.5 * np.count_nonzero(mask):
                continue
            ratio = h / w
            if 1.8 <= ratio <= 3.2:
                feet_per_pixel.append(DOOR_HEIGHT / h)
            elif ratio < 1.6:  # lower part hidden behind a gate or wall
                feet_per_pixel.append(DOOR_WIDTH / w)
        source = "door"
        if not feet_per_pixel:
            heights = []
            for mask, score in windows:
                w, h = cls._box(mask)
                if score >= 0.7 and w >= 12 and 0.5 <= h / w <= 2.2:
                    heights.append(h)
            if heights:
                # Partly hidden windows look short, so lean towards the taller ones.
                feet_per_pixel, source = [WINDOW_HEIGHT / float(np.percentile(heights, 75))], "window"
        if not feet_per_pixel:
            span = cls._box(house)[0] if house is not None else width
            guess, source = HOUSE_WIDTH / max(span, 1), "assumed"
            if gate.any():
                # The gate stands nearer than the house, so alone it would make the house too small.
                guess, source = (guess * GATE_HEIGHT / cls._box(gate)[1]) ** 0.5, "gate"
            feet_per_pixel = [guess]
        return {"feet_across": round(float(np.median(feet_per_pixel)) * width, 2), "source": source}

    def detect(self, image: Image.Image) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        self._load()
        image = self._prepare_image(image)
        image_area = image.width * image.height
        found: dict[str, tuple[np.ndarray, float]] = {}
        openings: dict[str, list[tuple[np.ndarray, float]]] = {"window": [], "exterior entrance door": []}

        with (
            self._inference_lock,
            torch.inference_mode(),
            torch.autocast(device_type="cuda", dtype=torch.bfloat16),
        ):
            self._model.to("cuda")
            state = self._processor.set_image(image)

            self._processor.set_confidence_threshold(0.35)
            houses, _ = self._instances("house", state)
            house = max(houses, key=np.count_nonzero, default=None)
            if house is not None and house.mean() < 0.05:
                house = None
            if house is not None:
                reach = max(3, round(max(image.size) * 0.012)) | 1
                house = cv2.dilate(house.astype(np.uint8), np.ones((reach, reach), np.uint8)) > 0

            for spec in SURFACES:
                combined = np.zeros((image.height, image.width), dtype=bool)
                best = 0.0
                self._processor.set_confidence_threshold(spec.threshold)
                for prompt in spec.prompts:
                    for mask, score in zip(*self._instances(prompt, state)):
                        if house is not None and spec.id in HOUSE_PARTS:
                            if np.count_nonzero(mask & house) < 0.5 * np.count_nonzero(mask):
                                continue
                            mask = mask & house
                        if prompt in openings:
                            openings[prompt].append((mask, score))
                        combined |= mask
                        best = max(best, score)
                found[spec.id] = (combined, best)

        scale = self._estimate_scale(
            openings["exterior entrance door"], openings["window"], found["gate"][0], house, image.width
        )

        for surface_id in ("boundary-wall", "main-walls"):
            mask, best = found[surface_id]
            others = np.zeros_like(mask)
            for other_id, (other, _) in found.items():
                if other_id not in {surface_id, "main-walls"}:
                    others |= other
            found[surface_id] = (self._solidify(mask & ~others, others), best)

        regions: list[dict[str, Any]] = []
        for spec in SURFACES:
            combined, best = found[spec.id]
            polygons = self._polygons_from_mask(
                combined,
                min_area=max(36.0, image_area * spec.min_area_ratio),
            )
            if not polygons:
                continue
            regions.append(
                {
                    "id": spec.id,
                    "label": spec.label,
                    "area": f"{combined.mean() * 100:.1f}% of view",
                    "color": spec.color,
                    "included": True,
                    "reviewed": False,
                    "needs_review": best < REVIEW_SCORE,
                    "confidence": round(best, 3),
                    "polygons": polygons,
                    # Exact shape for image generation; the outline above is simplified for editing.
                    "mask": self._encode_mask(combined),
                }
            )

        return regions, scale
