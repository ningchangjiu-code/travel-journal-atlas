"""Register the supplied China painting and prepare geographically aligned detail."""
from __future__ import annotations

import argparse
from functools import lru_cache
import hashlib
from importlib.util import module_from_spec, spec_from_file_location
from itertools import accumulate
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from atlas_painting import interpolate, smooth
from atlas_composition import blur, focus
from atlas_environment import Environment, compose_environment, extend_clouds

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "assets" / "atlas" / "artwork"
MATERIALS = ART.parent / "materials" / "panorama"
SPEC = spec_from_file_location("atlas_lab", ROOT / "tools" / "build-map-lab.py")
LAB = module_from_spec(SPEC)
SPEC.loader.exec_module(LAB)
SOURCE = LAB.source
WIDTH = 2880
CHINA_IDS = ("156", "158", "344", "446")
CHINA_FRAME = [70, 11, 139, 56]
CHINA_OVERVIEW = [72, 15.8, 136.5, 54.35]
# The image can differ from Mercator in mountain height and shoreline curvature.
# The affine part sets the broad framing and the smooth residuals align landmarks.
RADIUS = 8.0
ORIGIN = (105, -40)
MAX_RELATIVE_STRETCH = 2.8
DETAIL_PIGMENTS = {
    "qinling": ("lowlands", 1, (55, 94, 73), (232, 220, 174)),
    "kunlun": ("highlands", 0, (49, 88, 104), (240, 230, 204)),
    "tianshan": ("highlands", 2, (54, 92, 85), (234, 218, 171)),
    "yangtze": ("lowlands", 0, (63, 103, 75), (231, 222, 173)),
    "yellow": ("basins", 1, (117, 96, 63), (244, 222, 170)),
    "hills": ("lowlands", 1, (51, 102, 80), (225, 226, 176)),
}


def rgb_image(array):
    return Image.fromarray(np.uint8(np.round(np.clip(array, 0, 255))))


def save(image, filename):
    path = ART / filename
    temporary = path.with_suffix(".tmp.webp")
    image.save(temporary, quality=91, alpha_quality=94, method=5)
    temporary.replace(path)


def restore_river_banks(original, paths):
    """Retouch only the painted main channels that will be redrawn from vectors."""
    mask_image = Image.new("L", original.size)
    pen = ImageDraw.Draw(mask_image)
    for path in paths:
        pen.line([tuple(point) for point in path], width=16, fill=255, joint="curve")
    if not paths:
        return np.asarray(original, dtype=np.float32)
    mask = np.asarray(mask_image, dtype=np.float32) / 255
    original_array = np.asarray(original, dtype=np.float32)
    valid = 1 - mask
    alpha = np.asarray(mask_image.filter(ImageFilter.GaussianBlur(2)), dtype=np.float32) / 255
    radius = 13
    shade = np.asarray(rgb_image(valid * 255).filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32)
    neighbors = np.asarray(rgb_image(original_array * valid[..., None]).filter(
        ImageFilter.GaussianBlur(radius)), dtype=np.float32)
    restored = neighbors * (255 / np.maximum(shade, 1))[..., None]
    return original_array + (restored - original_array) * alpha[..., None]


def kernel(dx, dy):
    r2 = (dx * dx + dy * dy) / RADIUS**2
    return np.exp(-r2 * .5)


def china_polygons():
    document = (ROOT / "atlas-geography.js").read_text(encoding="utf-8")
    geo = json.loads(document.partition("window.TRAVEL_ATLAS_GEOGRAPHY = ")[2].strip().rstrip(";"))
    sx, sy = geo["transform"]["scale"]
    tx, ty = geo["transform"]["translate"]

    @lru_cache
    def arc(index):
        return [(x * sx + tx, y * sy + ty) for x, y in zip(
            accumulate(point[0] for point in geo["arcs"][index]),
            accumulate(point[1] for point in geo["arcs"][index]))]

    return [
        [[point for index in ring for point in (arc(index) if index >= 0 else reversed(arc(~index)))]
         for ring in polygon]
        for code, polygons in geo["countries"] if str(code) in CHINA_IDS for polygon in polygons
    ]


def china_scroll(pixels, companion, bounds):
    """Combine the registered centre and surrounding landscape."""
    height, width = pixels.shape[:2]
    west, south, east, north = bounds
    top, bottom = SOURCE.mercator_y(north), SOURCE.mercator_y(south)
    density = width / (east - west)
    x = west + (np.arange(width, dtype=np.float32)[None, :] + .5) / density
    y = top + (np.arange(height, dtype=np.float32)[:, None] + .5) * (bottom - top) / height
    lat = np.degrees(np.arctan(np.sinh(-np.radians(y))))
    china = np.asarray(SOURCE.natural_earth_mask(bounds, width, height, china_polygons())) > 127
    land = LAB.land_mask(bounds, width, height)
    mainland_wash = blur(china, density * .20)
    silhouette = blur(china, density * .11)
    shore = blur(china, density * .53)
    foreign = blur(land & ~china, density * .66)
    sea_extent = np.maximum.reduce((
        focus(x, lat, (119, 39.3), (5.1, 4.6), -18),
        focus(x, lat, (122.0, 35.5), (5.2, 5.8), -19),
        focus(x, lat, (123.6, 28.4), (7.6, 9.0), -13),
        focus(x, lat, (113.6, 19.4), (9.5, 6.1), 17),
        .57 * focus(x, lat, (118.9, 21.8), (9.2, 4.5), 33),
    ))
    sea_alpha = np.maximum(.89 * sea_extent, 1.75 * shore)
    sea_alpha = np.minimum(sea_alpha, 1) * ~land * (1 - smooth(.025, .48, foreign))

    # Where a painted shore deviates from the source coast, wash the actual
    # water in the same palette instead of carrying the misplaced land across.
    rgb = pixels[..., :3].astype(np.float32)
    painted_water = smooth(4, 35, np.minimum(rgb[..., 1], rgb[..., 2]) - rgb[..., 0])
    original_opacity = pixels[..., 3].astype(np.float32) / 255
    water_weight = .93 * painted_water * original_opacity
    water_tone = np.array((160, 200, 189), dtype=np.float32)
    water = water_tone + (rgb - water_tone) * water_weight[..., None]
    # Correct open-sea colour bleeding into the painted mainland at shorelines.
    near_water = blur(~land, density * .48)
    shore_correction = china * smooth(.035, .39, near_water) * painted_water
    coast_tone = np.array((185, 193, 144), dtype=np.float32)
    rgb = rgb + (coast_tone - rgb) * (.78 * shore_correction)[..., None]
    inside_alpha = china * np.minimum(1, .24 + .79 * silhouette) * original_opacity
    paper = np.array((246, 235, 211), dtype=np.float32)
    edge_wash = .27 * mainland_wash * ~china * (1 - sea_alpha)
    water = water + (paper - water) * (1 - sea_alpha[..., None]) * .10
    rgb = np.where(china[..., None], rgb, water)
    rgb = rgb + (paper - rgb) * edge_wash[..., None]
    alpha = np.maximum(inside_alpha, np.maximum(sea_alpha, edge_wash))
    painted_core = np.asarray(LAB.img(rgb, alpha))
    return compose_environment(pixels, painted_core, companion, land, china, x, lat, density)


class Registration:
    def __init__(self, controls, bounds):
        self.x = np.asarray([point[1] for point in controls], dtype=np.float64)
        self.y = np.asarray([SOURCE.mercator_y(point[2]) for point in controls], dtype=np.float64)
        weights = np.asarray([point[5] if len(point) > 5 else 1 for point in controls])
        self.target = np.asarray([point[3:5] for point in controls])
        terms = np.stack((np.ones_like(self.x), self.x - ORIGIN[0], self.y - ORIGIN[1]), axis=1)
        self.affine = np.linalg.lstsq(terms * weights[:, None], self.target * weights[:, None], rcond=None)[0]
        residual = self.target - terms @ self.affine
        design = kernel(self.x - self.x[:, None], self.y - self.y[:, None])
        self.regularization = .035
        for _ in range(9):
            self.displacements = np.linalg.solve(
                design + np.diag(self.regularization / weights**2), residual)
            if self.valid_grid(bounds):
                break
            self.regularization *= 1.7
        else:
            raise ValueError("The registration folds or stretches the painting. Check the control points.")

    def pixels(self, x, y):
        u = self.affine[0, 0] + self.affine[1, 0] * (x - ORIGIN[0]) + self.affine[2, 0] * (y - ORIGIN[1])
        v = self.affine[0, 1] + self.affine[1, 1] * (x - ORIGIN[0]) + self.affine[2, 1] * (y - ORIGIN[1])
        for px, py, (du, dv) in zip(self.x, self.y, self.displacements):
            influence = kernel(x - px, y - py)
            u = u + influence * du
            v = v + influence * dv
        return u, v

    def valid_grid(self, bounds):
        west, south, east, north = bounds
        x = np.linspace(west, east, 180)[None, :]
        y = np.linspace(SOURCE.mercator_y(north), SOURCE.mercator_y(south), 130)[:, None]
        u, v = self.pixels(x, y)
        uy, ux = np.gradient(u, float(y[1, 0] - y[0, 0]), float(x[0, 1] - x[0, 0]))
        vy, vx = np.gradient(v, float(y[1, 0] - y[0, 0]), float(x[0, 1] - x[0, 0]))
        relative_area = (ux * vy - uy * vx) / np.linalg.det(self.affine[1:])
        return relative_area.min() > .27 and relative_area.max() < MAX_RELATIVE_STRETCH


def export_overview(config):
    bounds = config["bounds"]
    source_path = ART / config["source"]
    with Image.open(source_path) as original:
        if list(original.size) != config["size"]:
            raise ValueError("The registration must be calibrated for this source image size.")
        source = restore_river_banks(original.convert("RGB"), config.get("paintedRiverTraces", []))
    surroundings = json.loads((ART / "china-environment.json").read_text(encoding="utf-8"))
    environment_path = ART / surroundings["source"]
    with Image.open(environment_path) as original:
        if list(original.size) != config["size"]:
            raise ValueError("The environment anchors must match the supplied companion image size.")
        environment = Environment(np.asarray(original.convert("RGB"), dtype=np.float32), surroundings["anchors"])
    registration = Registration(config["controls"], bounds)
    height, _ = LAB.projection(bounds, WIDTH)
    west, south, east, north = bounds
    top, bottom = SOURCE.mercator_y(north), SOURCE.mercator_y(south)
    x = west + (np.arange(WIDTH, dtype=np.float32)[None, :] + .5) * (east - west) / WIDTH
    y = top + (np.arange(height, dtype=np.float32)[:, None] + .5) * (bottom - top) / height
    pixels = np.empty((height, WIDTH, 4), dtype=np.uint8)
    companion = np.empty((height, WIDTH, 3), dtype=np.uint8)
    for start in range(0, height, 128):
        rows = slice(start, start + 128)
        u, v = registration.pixels(x, y[rows])
        canvas_edge = np.minimum(np.minimum(u, source.shape[1] - 1 - u),
                                 np.minimum(v, source.shape[0] - 1 - v))
        pixels[rows, :, :3] = np.uint8(np.round(np.clip(interpolate(source, u, v), 0, 255)))
        pixels[rows, :, 3] = np.round(255 * smooth(-.4, 55, canvas_edge)).astype(np.uint8)
        companion[rows] = environment.sample(u, v)
    save(Image.fromarray(pixels), "china-painting-registered.webp")
    scale_y = height / (bottom - top)
    north_margin, south_margin = round(scale_y * 13), round(scale_y * 19)
    scene = china_scroll(pixels, companion, bounds)
    scene = extend_clouds(scene, north_margin, south_margin, WIDTH / (east - west))
    def latitude(projected):
        return float(np.degrees(np.arctan(np.sinh(-np.radians(projected)))))

    scene_bounds = [west, latitude(bottom + south_margin / scale_y),
                    east, latitude(top - north_margin / scale_y)]
    save(scene, "china-scroll.webp")

    u, v = registration.pixels(registration.x, registration.y)
    error = np.hypot(u - registration.target[:, 0], v - registration.target[:, 1])
    primary = np.array([len(control) == 5 for control in config["controls"]])
    print(f"Registration: {WIDTH} × {height}; {len(error)} control points; "
          f"median {np.median(error):.1f} source px; primary landmark median {np.median(error[primary]):.1f} px "
          f"(regularization {registration.regularization:.3f})", flush=True)
    for control, deviation in zip(config["controls"], error):
        if deviation > 27:
            print(f"  {control[0]}: {deviation:.0f} px", flush=True)

    manifest = {
        "bounds": bounds,
        "size": [WIDTH, height],
        "image": "artwork/china-painting-registered.webp",
        "scope": {"image": "artwork/china-scroll.webp?v=environment", "bounds": CHINA_FRAME,
                  "overview": CHINA_OVERVIEW, "regions": CHINA_IDS, "artBounds": scene_bounds},
        "sourceSha256": hashlib.sha256(source_path.read_bytes()).hexdigest(),
        "environmentSha256": hashlib.sha256(environment_path.read_bytes()).hexdigest(),
        "details": {name: {"bounds": spec[2], "image": f"artwork/{name}-etched.webp"}
                    for name, spec in LAB.PATCHES.items() if name != "china"},
    }
    (ART / "china-painting.js").write_text(
        "window.TRAVEL_ATLAS_PAINTING = " + json.dumps(manifest, separators=(",", ":")) + ";\n",
        encoding="utf-8")


@lru_cache
def dry_pigment(sheet, panel):
    with Image.open(MATERIALS / f"{sheet}.webp") as plate:
        start = round(plate.width * panel / 3) + 12
        end = round(plate.width * (panel + 1) / 3) - 12
        crop = plate.crop((start, 12, end, plate.height - 12)).convert("L")
        low_pass = crop.filter(ImageFilter.GaussianBlur(14))
    ink = np.asarray(crop, dtype=np.float32) - np.asarray(low_pass, dtype=np.float32)
    return np.clip(ink / 48, -1, 1)


def export_detail(name, spec):
    zoom, width, bounds = spec
    height, locate = LAB.projection(bounds, width)
    elevation = SOURCE.load_elevation(bounds, zoom, width, height)
    land = LAB.land_mask(bounds, width, height)
    lakes = np.asarray(SOURCE.natural_earth_mask(bounds, width, height, LAB.lake_polygons())) > 127
    field = LAB.fields(elevation, bounds)
    banks = LAB.river_banks(width, height, locate, bounds)
    edge = LAB.feather((height, width))
    texture = smooth(.009, .115, field["slope"])
    enabled = (land & ~lakes) * (1 - .88 * banks) * edge
    sheet, panel, dark, light = DETAIL_PIGMENTS[name]
    material = dry_pigment(sheet, panel)
    x, y = field["longitudes"], field["mercator"][:, None]
    u = (1 - abs((x / .58 + .08 * field["ridge"] + .12 * np.sin(y * 1.4)) % 2 - 1)) * (material.shape[1] - 1)
    v = (1 - abs((y / .63 + .06 * field["valley"] + .15 * np.sin(x * 2.6)) % 2 - 1)) * (material.shape[0] - 1)
    pigment = interpolate(material, u, v)
    lighting = (field["dx"] * .70 + field["dy"] * .54) / field["spacing"]
    pigment *= .07 + .13 * texture
    response = lighting + pigment
    shadow = smooth(.021, .24, -response)
    highlight = smooth(.025, .23, response)
    color = np.where((response > 0)[..., None], light, dark)
    alpha = enabled * (.19 + .81 * texture) * (shadow * .49 + highlight * .37)
    save(LAB.img(color, alpha), f"{name}-etched.webp")
    print(f"Detail {name}: {width} × {height}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only-overview", action="store_true")
    args = parser.parse_args()
    config = json.loads((ART / "china-registration.json").read_text(encoding="utf-8"))
    SOURCE.CACHE.mkdir(exist_ok=True)
    export_overview(config)
    if not args.only_overview:
        for name, spec in LAB.PATCHES.items():
            if name != "china":
                export_detail(name, spec)
