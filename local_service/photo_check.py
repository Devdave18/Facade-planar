"""Turns away photos that are too poor to map or measure, and says how to fix them."""
from __future__ import annotations

import cv2
import numpy as np
from PIL import Image

MIN_LONG_SIDE = 640
MIN_SHORT_SIDE = 400
# Detail left in the least sharp direction, relative to contrast. Sharp photos score
# 5 and more, slightly soft ones 1 and more, unusable ones below 0.4.
MIN_SHARPNESS = 0.4
DARK_HIGHLIGHTS = 60  # even the brightest 5% of the photo is below this (0-255)
DARK_AVERAGE = 24
WHITE_SHARE = 0.6


def sharpness(gray: np.ndarray) -> float:
    """Looks in four directions, because camera shake blurs only along its own direction."""
    smooth = cv2.GaussianBlur(gray.astype(np.float32), (0, 0), 0.8)  # keeps sensor noise from counting as detail
    line = np.float32([[1, -2, 1]])
    diagonal = np.diag(line[0])
    detail = min(float(cv2.filter2D(smooth, -1, kernel).var()) for kernel in (line, line.T, diagonal, np.fliplr(diagonal)))
    return 1000 * detail / max(float(smooth.var()), 1.0)


def photo_problem(photo: Image.Image) -> str | None:
    width, height = photo.size
    if max(width, height) < MIN_LONG_SIDE or min(width, height) < MIN_SHORT_SIDE:
        return f"This photo is too small ({width} × {height}). Use the original photo, at least {MIN_LONG_SIDE} × {MIN_SHORT_SIDE}."

    gray = np.array(photo.convert("L"))
    ratio = 1000 / max(width, height)
    gray = cv2.resize(gray, (round(width * ratio), round(height * ratio)), interpolation=cv2.INTER_AREA if ratio < 1 else cv2.INTER_CUBIC)

    if np.percentile(gray, 95) < DARK_HIGHLIGHTS or gray.mean() < DARK_AVERAGE:
        return "This photo is too dark to see the surfaces. Take it again in daylight."
    if np.mean(gray >= 250) > WHITE_SHARE:
        return "This photo is too bright, so the surfaces are washed out. Take it again without the sun behind the house."
    if sharpness(gray) < MIN_SHARPNESS:
        return "This photo is too blurry to find exact edges. Hold the phone steady, tap the house to focus and take it again."
    return None
