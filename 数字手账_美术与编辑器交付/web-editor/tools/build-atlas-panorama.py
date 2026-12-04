"""Paint the China panorama with HUBWAY materials and registered Web Mercator data."""
from __future__ import annotations

import argparse
from itertools import accumulate
import json
from functools import lru_cache
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import numpy as np
from PIL import Image

import atlas_composition as composition

ROOT = Path(__file__).resolve().parents[1]
SPEC = spec_from_file_location("atlas_lab", ROOT / "tools" / "build-map-lab.py")
LAB = module_from_spec(SPEC)
SPEC.loader.exec_module(LAB)
SOURCE = LAB.source
MATERIALS = ROOT / "assets" / "atlas" / "materials" / "panorama"
PATCHES = {**LAB.PATCHES, "china": (6, 2880, SOURCE.CHINA)}

# Plate and panel, repeat length in projected degrees, ink colour, pigment contrast.
PIGMENTS = {
    "plateau": ("highlands", 0, (12, 13), (166, 184, 146), 1.01),
    "rock": ("highlands", 2, (13, 12), (104, 135, 117), .58),
    "dune": ("basins", 0, (10, 11), (223, 174, 107), 1.02),
    "loess": ("basins", 1, (8, 10), (191, 137, 79), .98),
    "hill": ("lowlands", 1, (8, 10), (104, 154, 112), 1.10),
    "lake": ("rivers", 1, (5, 6), (86, 165, 151), .92),
    "coast": ("waters", 0, (13, 19), (143, 201, 183), .78),
    "mist": ("waters", 2, (21, 13), (238, 235, 211), .91),
}


@lru_cache
def plate(name):
    with Image.open(MATERIALS / f"{name}.webp") as image:
        return np.array(image.convert("RGB"))


@lru_cache
def pigment(name):
    sheet, panel, _, tone, contrast = PIGMENTS[name]
    source = plate(sheet)
    left = round(source.shape[1] * panel / 3) + 10
    right = round(source.shape[1] * (panel + 1) / 3) - 10
    crop = source[6:-6, left:right].astype(np.float32)
    return np.clip((crop - crop.mean(axis=(0, 1))) * contrast + tone, 0, 255).astype(np.float32)


def reflect(coordinate):
    return 1 - np.abs(coordinate % 2 - 1)


def sample(name, x, y):
    asset = pigment(name)
    _, panel, (period_x, period_y), _, _ = PIGMENTS[name]
    u = reflect((x + .57 * np.sin(y * .22)) / period_x + .27 * panel)
    v = reflect((y + .58 * np.sin(x * .33 + y * .25)) / period_y + .19 * panel)
    return LAB.atlas_painting.interpolate(asset, u * (asset.shape[1] - 1), v * (asset.shape[0] - 1))


def context_mask(bounds, width, height):
    """A soft wash around the China outline in the existing world data."""
    document = (ROOT / "atlas-geography.js").read_text(encoding="utf-8")
    topology = json.loads(document.partition("window.TRAVEL_ATLAS_GEOGRAPHY = ")[2].strip().rstrip(";"))
    (sx, sy) = topology["transform"]["scale"]
    (tx, ty) = topology["transform"]["translate"]
    china = next(rings for code, rings in topology["countries"] if str(code) == "156")

    @lru_cache
    def vertices(index):
        arc = topology["arcs"][index]
        return [(x * sx + tx, y * sy + ty) for x, y in zip(
            accumulate(point[0] for point in arc), accumulate(point[1] for point in arc))]

    def ring(arcs):
        return [point for index in arcs
                for point in (vertices(index) if index >= 0 else reversed(vertices(~index)))]

    polygons = [[ring(arcs) for arcs in polygon] for polygon in china]
    mask = np.asarray(SOURCE.natural_earth_mask(bounds, width, height, polygons), dtype=np.float32) / 255
    return composition.blur(mask, width / (bounds[2] - bounds[0]) * 2.35)


@lru_cache(maxsize=1)
def reference():
    _, width, bounds = PATCHES["china"]
    height, _ = LAB.projection(bounds, width)
    _, land, field = LAB.national_terrain()[:3]
    reference_bounds = LAB.PATCHES["china"][2]
    frame = LAB.projected_frame(reference_bounds)
    _, locate = LAB.projection(reference_bounds, land.shape[1])
    ranges = LAB.atlas_painting.ridge_catalog(
        field, land, frame, locate, composition.range_guides(LAB.RIDGES),
        LAB.ridge_samples, add_branches=False, forms=composition.FORMS)
    return context_mask(bounds, width, height), ranges


def sample_context(field, mask):
    west, top, east, bottom = LAB.projected_frame(PATCHES["china"][2])
    x = (field["longitudes"] - west) * mask.shape[1] / (east - west) - .5
    y = (field["mercator"][:, None] - top) * mask.shape[0] / (bottom - top) - .5
    return LAB.atlas_painting.interpolate(mask, x, y)


def paint_strip(field, ground, lakes, ice, shelf, depth, rivers, coast_edge, context):
    x, lat, y = field["longitudes"], field["latitudes"], field["mercator"][:, None]
    height, relief = field["regular"], field["rugged"]
    f = LAB.unit
    blend = composition.wash
    west, east = composition.hierarchy(field)
    relief_mass = f(relief, 18, 170)
    mass = f(field["mountain_body"], .08, .66)
    paper_grain = sample("mist", x, y) - np.array(PIGMENTS["mist"][3], dtype=np.float32)
    paper = np.array(composition.PAPER, dtype=np.float32) + paper_grain * .11

    plateau_extent = composition.focus(x, lat, (87.7, 32.9), (19.6, 8.4), -12)
    plateau = plateau_extent * f(field["upland_surface"], 2770, 4520)
    plateau_interior = plateau * (1 - .92 * f(field["mountain_body"], .21, .69))
    western_ranges = west * (mass * .72 + relief_mass * .28)
    slope_body = west * f(height, 1820, 4210) * f(field["mountain_body"], .075, .43)
    passes = f(field["ridge"], .02, .64)
    northern_basin = composition.focus(x, lat, (83.3, 39.6), (10.1, 3.6), 10)
    northern_basin = np.maximum(northern_basin, .65 * composition.focus(x, lat, (87.8, 46), (7.5, 3.3)))
    dunes = northern_basin * (1 - f(height, 1850, 3400)) * (1 - .95 * relief_mass)
    loess = composition.focus(x, lat, (107.8, 36.8), (7.5, 4.5), -12) * f(height, 390, 1310)
    loess *= 1 - f(height, 2600, 3400)
    east_plain = composition.focus(x, lat, (116.1, 35.4), (13.0, 12.4), 25) * (1 - f(height, 280, 940))
    yangtze = composition.focus(x, lat, (113.8, 30.45), (12.2, 4.4), 6) * (1 - f(height, 310, 940))
    low_foothills = f(field["upland_surface"], 108, 430) * (1 - f(field["upland_surface"], 1700, 2660))
    east_hills = east * (.34 * mass + .34 * relief_mass + .32 * low_foothills)
    east_hills *= (1 - .68 * yangtze) * (1 - .68 * west) * (.52 + .48 * context)
    valley = rivers * (1 - .72 * relief_mass)

    # Large continuous colour shapes set the reading order before details
    # enter. The dry-basin and floodplain interiors take a mostly clear wash.
    land = blend(paper, (229, 219, 174), east_plain * context * .64)
    land = blend(land, (181, 198, 142), yangtze * context * .42)
    land = blend(land, (212, 177, 114), dunes * .48)
    land = blend(land, sample("dune", x, y), dunes * relief_mass * .22)
    land = blend(land, (199, 156, 99), loess * mass * .39)
    land = blend(land, sample("loess", x, y), loess * relief_mass * .19)
    land = blend(land, (160, 170, 124), plateau * (.46 + .29 * mass))
    land = blend(land, (209, 197, 152), plateau_interior * .58)
    land = blend(land, sample("plateau", x, y), plateau_interior * (.066 + .13 * relief_mass))
    land = blend(land, sample("hill", x, y), east_hills * .57)
    land = blend(land, (103, 145, 115), east_hills * .39)
    land = blend(land, (151, 179, 139), valley * context * .29)

    # Read the large slopes first, then lay a quieter dry brush on their folds.
    gx = (field["upland_dx"] * 5.1 + field["dx"] * 1.2) / field["spacing"]
    gy = (field["upland_dy"] * 5.1 + field["dy"] * 1.2) / field["spacing"]
    shade = (.72 + .41 * gx + .56 * gy) / np.sqrt(1 + gx * gx + gy * gy) - .72
    shadow = f(-shade, .012, .37)
    highlight = f(shade, .013, .27)
    mountain_ink = (.38 * slope_body + .57 * western_ranges) * (1 - .74 * plateau_interior)
    land = blend(land, (66, 111, 101), mountain_ink)
    land = blend(land, sample("rock", x + .07 * field["ridge"], y - .045 * field["ridge"]),
                 western_ranges * (.14 + .17 * passes) * (1 - .69 * plateau_interior))
    land = blend(land, (37, 79, 76), western_ranges * shadow * .77)
    land = blend(land, (64, 103, 80), east_hills * shadow * .55)
    land = blend(land, (235, 222, 174), highlight * (western_ranges * .31 + east_hills * .23))
    snowline = 5600 - 43 * (lat - 32)
    high_glaciers = composition.focus(x, lat, (86.2, 28.4), (15.2, 2.9), -13)
    snow = np.maximum(ice * .73, f(height - snowline, 75, 840) * f(relief, 78, 300))
    snow_light = (.12 + .32 * passes + .15 * highlight) * (1 + .46 * high_glaciers)
    land = blend(land, (239, 235, 213), snow * west * snow_light)

    # Add a higher band of atmospheric distance around the valley and beyond the focal area.
    quiet_context = (1 - context) * (1 - west) * (.46 + .21 * (1 - east))
    land = blend(land, paper, quiet_context)
    distant = (.26 * composition.focus(x, lat, (88, 49), (14, 5.9), -11) +
               .19 * composition.focus(x, lat, (103, 48.3), (12, 6.2), 17))
    land = blend(land, sample("hill", x, y), distant * f(field["mountain_body"], .035, .28))
    cloud = f(paper_grain.mean(axis=-1), -11, 20)
    atmosphere = composition.atmosphere(field, west, east, rivers, context) * (.79 + .26 * cloud)
    land = blend(land, paper, atmosphere)

    # Distant water is a quiet extension of the paper. Shallow shelves and
    # tidal lines carry the pigment, with no legible repeating offshore waves.
    shallows = f(depth, -1500, -45)
    shore = f(shelf, .012, .50)
    china_seas = np.maximum(
        composition.focus(x, lat, (121, 31.5), (13, 12), -22),
        composition.focus(x, lat, (115, 18.5), (14, 10.5), -14) * .84)
    sea = blend(paper, (179, 204, 193), .24 + .34 * shore + .25 * china_seas)
    sea = blend(sea, (111, 171, 160), (.10 + .43 * shore) * (.36 + .43 * shallows + .21 * china_seas))
    tidal = sample("coast", x, y)
    sea = blend(sea, tidal, shore * shallows * .12)
    sea = blend(sea, (233, 235, 209), coast_edge * .42)
    sea = blend(sea, (239, 236, 211), (1 - shore) * .29)
    lake = blend(np.array((163, 195, 182), dtype=np.float32), sample("lake", x, y),
                 np.full(ground.shape, .46, dtype=np.float32))
    sea = np.where(lakes[..., None], lake, sea)
    return np.where(ground[..., None], land, sea)


def build(name):
    zoom, width, bounds = PATCHES[name]
    height, locate = LAB.projection(bounds, width)
    elevation = SOURCE.load_elevation(bounds, zoom, width, height)
    land = LAB.land_mask(bounds, width, height)
    field = LAB.fields(elevation, bounds)
    lakes = np.asarray(SOURCE.natural_earth_mask(bounds, width, height, LAB.lake_polygons())) > 127
    ice = np.asarray(SOURCE.natural_earth_mask(bounds, width, height, SOURCE.natural_earth_polygons(
        "ne_50m_glaciated_areas.geojson")), dtype=np.float32) / 255
    ground = land & ~lakes
    depth = SOURCE.soften_surface(np.minimum(elevation, 0), max(1, round(8000 / field["metres"])))
    pixels_per_degree = width / (bounds[2] - bounds[0])
    shelf = composition.blur(land, pixels_per_degree * 1.75)
    coast_edge = composition.blur(land, pixels_per_degree * .061) * ~land
    rivers = LAB.river_valley_mask(width, height, locate, bounds)
    context_ref, ranges = reference()
    context = context_ref if name == "china" else sample_context(field, context_ref)
    body = LAB.unit(field["rugged"], 13, 192)
    field["mountain_body"] = composition.blur(body, pixels_per_degree * .68)
    field["upland_surface"] = SOURCE.soften_surface(field["regular"], max(1, round(pixels_per_degree * .21)))
    field["upland_dy"], field["upland_dx"] = np.gradient(field["upland_surface"])
    pixels = np.empty((height, width, 3), dtype=np.uint8)
    keys = ("latitudes", "mercator", "regular", "rugged", "valley", "ridge", "spacing",
            "dx", "dy", "mountain_body", "upland_surface", "upland_dx", "upland_dy")
    for start in range(0, height, 168):
        rows = slice(start, start + 168)
        strip = {key: field[key][rows] for key in keys}
        strip["longitudes"] = field["longitudes"]
        paint = paint_strip(strip, ground[rows], lakes[rows], ice[rows],
                            shelf[rows], depth[rows], rivers[rows], coast_edge[rows], context[rows])
        pixels[rows] = np.round(np.clip(paint, 0, 255)).astype(np.uint8)

    sheet = Image.fromarray(pixels).convert("RGBA")
    frame = LAB.projected_frame(bounds)
    support = ground * (1 - .94 * LAB.river_banks(width, height, locate, bounds))
    composition.brush_mountains(sheet, field, support, ice, frame, ranges, detail=name != "china")

    if name == "china":
        rows, cols = np.ogrid[:height, :width]
        edge = np.minimum(np.minimum(cols + .5, width - cols - .5) / (pixels_per_degree * 8),
                          np.minimum(rows + .5, height - rows - .5) / (pixels_per_degree * 7))
        sheet.putalpha(Image.fromarray(np.round(LAB.unit(edge, 0, 1) * 255).astype(np.uint8)))
    else:
        sheet.putalpha(Image.fromarray(np.round(LAB.feather((height, width)) * 255).astype(np.uint8)))

    path = LAB.OUT / f"{name}-panorama.webp"
    temporary = path.with_suffix(".tmp.webp")
    sheet.save(temporary, quality=88, alpha_quality=93, method=5)
    temporary.replace(path)
    print(f"{path.name}: {width} × {height} from DEM z{zoom} · {path.stat().st_size / 1024:.0f} KiB", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", choices=PATCHES)
    args = parser.parse_args()
    LAB.OUT.mkdir(parents=True, exist_ok=True)
    SOURCE.CACHE.mkdir(exist_ok=True)
    for name in PATCHES:
        if args.only in (None, name):
            build(name)
