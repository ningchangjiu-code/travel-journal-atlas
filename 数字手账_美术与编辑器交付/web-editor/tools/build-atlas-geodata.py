#!/usr/bin/env python3
"""Generate compact WGS84 vector overlays from Natural Earth 5.1.2 GeoJSON."""

import argparse
import json
from math import dist
from pathlib import Path
from tempfile import gettempdir
import urllib.request

from opencc import OpenCC
from shapely.geometry import LineString, shape
from shapely.ops import clip_by_rect, linemerge


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets" / "atlas"
CACHE = Path(gettempdir()) / "travel-atlas-geodata-v5.1.2"
SOURCE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/"
CHINA = (64, 8, 152, 62)
DIGITS = 3
SIMPLIFIED_CHINESE = OpenCC("t2s")

CN_CITIES = {
    "Beijing": "北京", "Shanghai": "上海", "Guangzhou": "广州", "Shenzhen": "深圳",
    "Chongqing": "重庆", "Chengdu": "成都", "Wuhan": "武汉", "Xi'an": "西安",
    "Xian": "西安", "Xianyang": "咸阳", "Lanzhou": "兰州", "Xining": "西宁",
    "Baoji": "宝鸡", "Hanzhong": "汉中", "Ankang": "安康", "Weinan": "渭南", "Tianshui": "天水",
    "Tongchuan": "铜川", "Shiyan": "十堰", "Yarkand": "莎车", "Hotan": "和田", "Korla": "库尔勒",
    "Gonggar": "贡嘎", "Nyingchi": "林芝", "Shigatse": "日喀则",
    "Urumqi": "乌鲁木齐", "Ürümqi": "乌鲁木齐", "Yinchuan": "银川",
    "Zhengzhou": "郑州", "Jinan": "济南", "Taiyuan": "太原", "Shijiazhuang": "石家庄",
    "Hohhot": "呼和浩特", "Nanjing": "南京", "Hangzhou": "杭州", "Hefei": "合肥",
    "Nanchang": "南昌", "Changsha": "长沙", "Nanning": "南宁", "Kunming": "昆明",
    "Guiyang": "贵阳", "Fuzhou": "福州", "Xiamen": "厦门", "Ningbo": "宁波",
    "Qingdao": "青岛", "Tianjin": "天津", "Shenyang": "沈阳", "Shenyeng": "沈阳", "Dalian": "大连",
    "Changchun": "长春", "Harbin": "哈尔滨", "Hong Kong": "香港", "Macau": "澳门",
    "Lhasa": "拉萨", "Lijiang": "丽江", "Dali": "大理", "Suzhou": "苏州",
    "Guilin": "桂林", "Sanya": "三亚", "Haikou": "海口", "Kaifeng": "开封", "Luoyang": "洛阳",
    "Turpan": "吐鲁番", "Kashgar": "喀什", "Garzê": "甘孜", "Garze": "甘孜",
    "Jiuzhaigou": "九寨沟", "Huangshan": "黄山", "Zhangjiajie": "张家界", "Taipei": "台北",
    "Tainan": "台南", "Kaohsiung": "高雄", "Taichung": "台中",
}

CHINA_MAJOR_CITIES = {
    "哈尔滨", "沈阳", "北京", "西安", "乌鲁木齐", "拉萨", "成都", "武汉",
    "上海", "广州", "昆明", "兰州", "呼和浩特", "厦门",
}
CHINA_REGION_ADM = {"CHN", "HKG", "MAC", "TWN"}
WORLD_OVERVIEW_COUNTRIES = {"AUS", "BRA", "CAN", "CHN", "IND", "RUS", "USA"}
WORLD_COUNTRY_ANCHORS = {"CHN": (106.7, 36.2), "USA": (-108.3, 37.8)}
SHORT_COUNTRY_NAMES = {"CHN": "中国", "KOR": "韩国", "PRK": "朝鲜", "MNG": "蒙古"}
WORLD_CITIES = {
    "New York": "纽约", "Washington, D.C.": "华盛顿", "Los Angeles": "洛杉矶", "Vancouver": "温哥华",
    "Toronto": "多伦多", "Mexico City": "墨西哥城", "Bogotá": "波哥大", "Lima": "利马",
    "Rio de Janeiro": "里约热内卢", "São Paulo": "圣保罗", "Buenos Aires": "布宜诺斯艾利斯",
    "London": "伦敦", "Paris": "巴黎", "Madrid": "马德里", "Lisbon": "里斯本", "Rome": "罗马",
    "Berlin": "柏林", "Moscow": "莫斯科", "Istanbul": "伊斯坦布尔", "Cairo": "开罗",
    "Cape Town": "开普敦", "Nairobi": "内罗毕", "Lagos": "拉各斯", "Dubai": "迪拜",
    "Tehran": "德黑兰", "New Delhi": "新德里", "Mumbai": "孟买", "Bangkok": "曼谷",
    "Singapore": "新加坡", "Jakarta": "雅加达", "Hanoi": "河内", "Seoul": "首尔",
    "Tokyo": "东京", "Osaka": "大阪", "Kyoto": "京都", "Taipei": "台北",
    "Sydney": "悉尼", "Auckland": "奥克兰",
}

RIVERS = {
    "Yangtze": "长江", "Tuotuo": "长江", "Tongtian": "长江", "Yellow": "黄河", "Huang": "黄河",
    "Lancang": "澜沧江", "Mekong": "湄公河", "Salween": "怒江",
    "Yarlung": "雅鲁藏布江", "Indus": "印度河", "Ganges": "恒河",
    "Brahmaputra": "布拉马普特拉河", "Murray": "墨累河",
    "Amazonas": "亚马孙河", "Amazon": "亚马孙河", "Nile": "尼罗河",
    "Mississippi": "密西西比河", "Missouri": "密苏里河",
    "Danube": "多瑙河", "Rhine": "莱茵河", "Volga": "伏尔加河",
    "Congo": "刚果河", "Lena": "勒拿河", "Ob": "鄂毕河",
    "Yenisei": "叶尼塞河", "Yellowstone": "黄石河",
    "Red": "红河", "Pearl": "珠江", "Xi": "西江", "Min": "岷江",
    "Dadu": "大渡河", "Jialing": "嘉陵江", "Han": "汉江",
    "Huai": "淮河", "Hai": "海河", "Amur": "黑龙江", "Songhua": "松花江",
    "Tarim": "塔里木河", "Wei": "渭河", "Yalong": "雅砻江", "Yarlung Tsangpo": "雅鲁藏布江",
    "Wu": "乌江", "Xiang": "湘江", "Gan": "赣江", "Yuan": "沅江", "Fen": "汾河",
    "Jing": "泾河", "Wuding": "无定河", "Luo": "洛河", "Bei": "北江",
}

CHINA_TRIBUTARIES = {
    "汉江", "嘉陵江", "乌江", "湘江", "赣江", "沅江", "雅砻江", "大渡河", "岷江",
    "渭河", "汾河", "泾河", "无定河", "洛河", "西江", "北江", "淮河", "海河", "松花江",
}

LAKES = {
    "Qinghai Hu": "青海湖", "Poyang Hu": "鄱阳湖", "Dongting Hu": "洞庭湖",
    "Tai Hu": "太湖", "Taihu": "太湖", "Er Hai": "洱海", "Dianchi Hu": "滇池",
    "Nam Co": "纳木错", "Namtso": "纳木错", "Siling Co": "色林错",
    "Issyk Kul": "伊塞克湖", "Caspian Sea": "里海", "Lake Baikal": "贝加尔湖",
    "Lake Superior": "苏必利尔湖", "Lake Victoria": "维多利亚湖",
    "Lake Tanganyika": "坦噶尼喀湖",
}

PHYSICAL = [
    ["continent", "北美洲", -115, 53, 1], ["continent", "南美洲", -61, -15, 1],
    ["continent", "欧洲", 17, 51, 1], ["continent", "非洲", 20, 3, 1],
    ["continent", "亚洲", 94, 46, 1], ["continent", "大洋洲", 137, -24, 1],
    ["continent", "南极洲", 0, -77, 1], ["mountain", "秦岭", 108, 33.9, 1],
    ["plateau", "青藏高原", 88, 34.5, 1], ["plateau", "内蒙古高原", 109, 42.5, 3],
    ["plain", "华北平原", 115.7, 36.2, 1], ["basin", "四川盆地", 105.5, 30.6, 1],
    ["mountain", "横断山脉", 99.5, 28.4, 2], ["mountain", "天山", 84, 42, 1],
    ["mountain", "昆仑山脉", 87, 36.2, 2], ["mountain", "喜马拉雅山脉", 85, 29.5, 1],
    ["peak", "珠穆朗玛峰", 86.925, 27.988, 3], ["peak", "太白山", 107.771, 33.954, 3],
    ["plain", "东北平原", 124.5, 45.1, 2], ["plateau", "黄土高原", 108, 36.7, 2],
    ["plateau", "云贵高原", 105.1, 25.9, 2], ["basin", "塔里木盆地", 84.3, 39.3, 2],
    ["desert", "塔克拉玛干沙漠", 83.3, 38.7, 3],
    ["mountain", "大巴山", 109.09, 31.71, 3], ["plain", "渭河平原", 108.38, 34.68, 2],
    ["basin", "汉中盆地", 107.3, 33.06, 3], ["mountain", "武夷山脉", 117.35, 27.41, 2],
    ["mountain", "南岭", 113.12, 25.03, 2],
    ["river", "渭河", 107.87, 34.32, 3], ["river", "汉江", 108.39, 32.83, 3],
    ["mountain", "阿尔卑斯山脉", 9.5, 46.6, 2], ["mountain", "安第斯山脉", -71, -25, 2],
    ["mountain", "落基山脉", -112, 43, 2], ["mountain", "阿巴拉契亚山脉", -82, 36.5, 3],
    ["mountain", "乌拉尔山脉", 60, 59, 3], ["mountain", "阿特拉斯山脉", -6.5, 32.8, 3],
    ["mountain", "大分水岭", 149, -28, 3], ["plain", "恒河平原", 82, 26, 3],
    ["desert", "撒哈拉沙漠", 13, 23, 2], ["desert", "戈壁", 103, 43, 2],
    ["desert", "阿拉伯沙漠", 44, 24, 3], ["sea", "太平洋", 157, 20, 1],
    ["sea", "大西洋", -36, 27, 1], ["sea", "印度洋", 82, -24, 1],
    ["sea", "北冰洋", 0, 78, 1], ["sea", "南大洋", 83, -58, 1], ["sea", "南海", 113, 12, 1],
    ["sea", "黄海", 123.2, 35.7, 1], ["sea", "东海", 127.7, 28.4, 2],
]


def load(name):
    filename = CACHE / f"{name}.geojson"
    if filename.exists() and filename.stat().st_size:
        try:
            return json.loads(filename.read_bytes())
        except (json.JSONDecodeError, UnicodeDecodeError):
            filename.unlink()
    CACHE.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(SOURCE + filename.name, headers={"User-Agent": "travel-atlas-geodata-builder"})
    with urllib.request.urlopen(request, timeout=40) as response:
        data = response.read()
    document = json.loads(data)
    filename.write_bytes(data)
    return document


def feature_data(name):
    return load(name)["features"]


def point(value):
    return [round(value[0], DIGITS), round(value[1], DIGITS)]


def simplified_name(name):
    return SIMPLIFIED_CHINESE.convert(name) if name else None


def line_data(geometry, extent=None, tolerance=0.015):
    if extent:
        geometry = clip_by_rect(geometry, *extent)
    if geometry.is_empty:
        return []
    geometry = geometry.simplify(tolerance, preserve_topology=True)
    if geometry.geom_type == "LineString":
        candidates = [geometry]
    elif geometry.geom_type == "MultiLineString":
        candidates = geometry.geoms
    else:
        candidates = [item for item in getattr(geometry, "geoms", []) if item.geom_type == "LineString"]
    return [
        [point(coordinate) for coordinate in part.coords]
        for part in candidates
        if len(part.coords) >= 2 and part.length >= 0.04
    ]


def polygon_data(geometry, extent=None, tolerance=0.015):
    if extent:
        geometry = clip_by_rect(geometry, *extent)
    if geometry.is_empty:
        return []
    geometry = geometry.simplify(tolerance, preserve_topology=True)
    if geometry.geom_type == "Polygon":
        candidates = [geometry]
    elif geometry.geom_type == "MultiPolygon":
        candidates = geometry.geoms
    else:
        candidates = [item for item in getattr(geometry, "geoms", []) if item.geom_type == "Polygon"]
    output = []
    for part in candidates:
        if part.area < 0.005:
            continue
        rings = [[point(coordinate) for coordinate in part.exterior.coords]]
        rings.extend([
            [point(coordinate) for coordinate in ring.coords]
            for ring in part.interiors if len(ring.coords) >= 4
        ])
        output.append(rings)
    return output


def in_extent(geometry, extent):
    bounds = geometry.bounds
    return (
        not geometry.is_empty
        and bounds[0] <= extent[2] and bounds[2] >= extent[0]
        and bounds[1] <= extent[3] and bounds[3] >= extent[1]
    )


def country_labels(extent=None):
    labels = []
    for feature in feature_data("ne_50m_admin_0_countries"):
        props = feature["properties"]
        code = props.get("ADM0_A3")
        name = SHORT_COUNTRY_NAMES.get(code) or simplified_name(props.get("NAME_ZH"))
        x, y = props.get("LABEL_X"), props.get("LABEL_Y")
        if not name or x is None or y is None or code in {"ATA", "TWN"}:
            continue
        if extent and not (extent[0] < x < extent[2] and extent[1] < y < extent[3]):
            continue
        if extent and code == "CHN":
            continue
        level = int(props.get("LABELRANK") or 8)
        rank = 2 if level <= 2 else 3 if level <= 3 else 4 if level <= 5 else 5
        if not extent and code in WORLD_OVERVIEW_COUNTRIES:
            rank = 1
            x, y = WORLD_COUNTRY_ANCHORS.get(code, (x, y))
        labels.append(["country", name, *point((x, y)), rank])
    return labels


def join_river_segments(paths):
    # Natural Earth divides the stems at water bodies. Roundoff between the
    # paired ends is less than 0.01 degrees in this 1:10m overview.
    ends = [(path, index) for path in paths for index in (0, -1)]
    remaining = set(range(len(ends)))
    while remaining:
        index = min(remaining)
        remaining.remove(index)
        path, end = ends[index]
        nearest = next((
            other for other in sorted(remaining, key=lambda item: dist(path[end], ends[item][0][ends[item][1]]))
            if ends[other][0] is not path
        ), None)
        if nearest is None:
            continue
        match, other_end = ends[nearest]
        if dist(path[end], match[other_end]) <= 0.010:
            match[other_end] = path[end]
            remaining.remove(nearest)
    return line_data(linemerge([LineString(path) for path in paths]), tolerance=0.002)


CHINA_STEMS = {
    "长江": (.79, 1), "黄河": (.58, 1), "珠江": (.86, 2),
    "黑龙江": (.48, 2), "雅鲁藏布江": (.63, 2), "澜沧江": (.32, 2),
}
CHINA_RIVER_NAMES = {
    "Maquan": "雅鲁藏布江", "Yarlung": "雅鲁藏布江", "Lancang": "澜沧江",
    "Xun": "珠江", "Xi": "珠江",
}


def china_data():
    land = []
    for feature in feature_data("ne_10m_land"):
        if not feature.get("geometry"):
            continue
        geometry = shape(feature["geometry"])
        if not in_extent(geometry, CHINA):
            continue
        land.extend(polygon_data(geometry, CHINA, 0.005))

    coastline = []
    for feature in feature_data("ne_10m_coastline"):
        if feature.get("geometry"):
            geometry = shape(feature["geometry"])
            if in_extent(geometry, CHINA):
                coastline.extend(line_data(geometry, CHINA, 0.004))

    regions = [
        ["sea", "南海", 114.5, 17.2, 1] if item[1] == "南海" else item for item in PHYSICAL
        if item[0] != "continent" and CHINA[0] <= item[2] <= CHINA[2] and CHINA[1] <= item[3] <= CHINA[3]
    ]
    regions.append(["sea", "渤海", 119.6, 38.4, 2])
    regions.extend(country_labels(CHINA))
    rivers = []
    major_rivers = {name: [] for name in CHINA_STEMS}
    for feature in feature_data("ne_10m_rivers_lake_centerlines"):
        properties = feature["properties"]
        if not feature.get("geometry"):
            continue
        geometry = shape(feature["geometry"])
        if not in_extent(geometry, CHINA):
            continue
        river_name = properties.get("name")
        name = CHINA_RIVER_NAMES.get(river_name) or RIVERS.get(properties.get("name_en")) or RIVERS.get(river_name)
        river_class = properties.get("featurecla")
        if name in major_rivers and river_class in {"River", "Lake Centerline"}:
            major_rivers[name].extend(line_data(geometry, CHINA, 0.003))
            continue
        if river_class != "River":
            continue
        if river_name == "Min" and geometry.centroid.x > 110:
            name = "闽江"
        elif river_name == "Han" and geometry.centroid.y < 27:
            name = "韩江"
        prominent = name in CHINA_TRIBUTARIES and geometry.length >= 1.6
        rank = 2 if properties.get("scalerank", 9) <= 3 or prominent else 3 if name else 4
        paths = line_data(geometry, CHINA, 0.009 if rank < 4 else 0.017)
        if paths:
            rivers.append([name, rank, paths])

    for name, paths in major_rivers.items():
        if not paths:
            continue
        merged_paths = join_river_segments(paths)
        rivers.append([name, 1, merged_paths])
        main = max((LineString(path) for path in merged_paths), key=lambda item: item.length)
        fraction, label_rank = CHINA_STEMS[name]
        if name == "珠江":
            mouth = min(paths, key=lambda path: min(dist((113.2, 22.93), xy) for xy in path))
            main = LineString(mouth)
            fraction = .68
        if name in {"长江", "黄河", "澜沧江", "雅鲁藏布江"} and main.coords[0][0] > main.coords[-1][0]:
            main = LineString(list(main.coords)[::-1])
        label = main.interpolate(main.length * fraction)
        regions.append(["river", name, *point(label.coords[0]), label_rank])

    lakes = []
    seen_lakes = set()
    for feature in feature_data("ne_10m_lakes"):
        if not feature.get("geometry"):
            continue
        geometry = shape(feature["geometry"])
        if not in_extent(geometry, CHINA) or geometry.area < 0.012:
            continue
        props = feature["properties"]
        name = LAKES.get(props.get("name")) or LAKES.get(props.get("name_en")) or simplified_name(props.get("name_zh"))
        area = geometry.area
        rank = 1 if area > 0.22 or name in {"青海湖", "鄱阳湖", "洞庭湖", "纳木错"} else 2 if area > 0.06 else 3
        shapes = polygon_data(geometry, CHINA, 0.008 if rank == 1 else 0.012)
        if not shapes:
            continue
        lakes.append([name, rank, shapes])
        if name and rank < 3:
            clipped = clip_by_rect(geometry, *CHINA)
            label = clipped.representative_point()
            key = (name, round(label.x, 2), round(label.y, 2))
            if key not in seen_lakes:
                if name in {"青海湖", "鄱阳湖", "洞庭湖", "贝加尔湖"}:
                    label_rank = 1
                elif name in {"太湖", "纳木错", "色林错", "兴凯湖", "呼伦湖", "伊塞克湖"}:
                    label_rank = 2
                else:
                    label_rank = 3
                regions.append(["lake", name, *point((label.x, label.y)), label_rank])
                seen_lakes.add(key)

    cities = []
    for feature in feature_data("ne_10m_populated_places_simple"):
        properties = feature["properties"]
        geometry = feature.get("geometry")
        if not geometry or geometry["type"] != "Point":
            continue
        if properties.get("adm0_a3") not in CHINA_REGION_ADM:
            continue
        longitude, latitude = geometry["coordinates"][:2]
        if not (CHINA[0] < longitude < CHINA[2] and CHINA[1] < latitude < CHINA[3]):
            continue
        name = CN_CITIES.get(properties.get("name"))
        if not name:
            continue
        if name == "大理" and properties.get("adm1name") != "Yunnan":
            continue
        scale = int(properties.get("scalerank", 10))
        rank = 1 if name in CHINA_MAJOR_CITIES else 2 if scale <= 3 else 3 if scale <= 6 else 4
        cities.append((scale, -int(properties.get("pop_max", 0)), ["city", name, *point((longitude, latitude)), rank]))
    cities.sort()
    seen_cities = set()
    for _, _, city in cities:
        if city[1] not in seen_cities:
            regions.append(city)
            seen_cities.add(city[1])

    borders = []
    for feature in feature_data("ne_10m_admin_0_boundary_lines_land"):
        if feature.get("geometry"):
            geometry = shape(feature["geometry"])
            if in_extent(geometry, CHINA):
                borders.extend(line_data(geometry, CHINA, 0.006))

    return {
        "extent": list(CHINA),
        "land": land,
        "coast": coastline,
        "borders": borders,
        "admin": [],
        "rivers": sorted(rivers, key=lambda item: item[1]),
        "lakes": sorted(lakes, key=lambda item: item[1]),
        "labels": regions,
        "metadata": {
            "source": "Natural Earth 5.1.2, 1:10m physical and cultural vectors; 1:50m global country label positions",
            "crs": "OGC:CRS84 (WGS84 longitude, latitude)",
            "license": "Public domain",
            "extent": "64,8,152,62",
            "notes": "Qinling is a cartographic label placed over the real relief. Named rivers follow source centerlines.",
        },
    }


def world_data():
    land = []
    for feature in feature_data("ne_50m_land"):
        if feature.get("geometry"):
            land.extend(polygon_data(shape(feature["geometry"]), tolerance=0.04))

    coastline = []
    for feature in feature_data("ne_50m_coastline"):
        if feature.get("geometry"):
            coastline.extend(line_data(shape(feature["geometry"]), tolerance=0.04))

    borders = []
    for feature in feature_data("ne_50m_admin_0_boundary_lines_land"):
        if feature.get("geometry"):
            borders.extend(line_data(shape(feature["geometry"]), tolerance=0.06))

    regional_overview = {"喜马拉雅山脉", "青藏高原", "戈壁", "恒河平原"}
    labels = []
    for kind, name, longitude, latitude, rank in PHYSICAL:
        is_regional = CHINA[0] <= longitude <= CHINA[2] and CHINA[1] <= latitude <= CHINA[3]
        if kind in {"continent", "sea"} or not is_regional or name in regional_overview:
            labels.append([kind, name, longitude, latitude, 2 if name in regional_overview else rank])
    labels.extend(country_labels())
    wanted_rivers = {
        "Amazon", "Amazonas", "Mississippi", "Missouri", "Yangtze", "Chang Jiang",
        "Yellow", "Huang", "Nile", "Ganges", "Danube", "Rhine", "Volga", "Mekong",
        "Lena", "Ob", "Yenisei", "Congo", "Niger", "Murray", "Colorado", "Amur",
        "Indus", "Irrawaddy", "Brahmaputra", "Paraná",
    }
    rivers = []
    labeled_rivers = set()
    for feature in feature_data("ne_50m_rivers_lake_centerlines"):
        properties = feature["properties"]
        if properties.get("featurecla") != "River" or not feature.get("geometry"):
            continue
        source_name = properties.get("name_en") or properties.get("name")
        scale = int(properties.get("scalerank") or 9)
        if scale > 7 or (scale > 4 and source_name not in wanted_rivers):
            continue
        geometry = shape(feature["geometry"])
        name = RIVERS.get(source_name)
        rank = 1 if source_name in {"Amazon", "Amazonas", "Mississippi", "Yangtze", "Chang Jiang", "Yellow", "Huang", "Nile"} else 2 if scale <= 4 else 3
        paths = line_data(geometry, tolerance=0.02 if rank == 1 else 0.04)
        if not paths:
            continue
        rivers.append([name, rank, paths])
        if name and name not in labeled_rivers:
            longest = max((LineString(path) for path in paths), key=lambda item: item.length)
            label = longest.interpolate(longest.length * 0.5)
            labels.append(["river", name, round(label.x, DIGITS), round(label.y, DIGITS), rank])
            labeled_rivers.add(name)

    lakes = []
    for feature in feature_data("ne_50m_lakes"):
        if not feature.get("geometry"):
            continue
        geometry = shape(feature["geometry"])
        area = geometry.area
        if area < 0.08:
            continue
        props = feature["properties"]
        name = LAKES.get(props.get("name")) or LAKES.get(props.get("name_en")) or simplified_name(props.get("name_zh"))
        rank = 1 if area > 1.5 else 2 if area > 0.35 else 3
        shapes = polygon_data(geometry, tolerance=0.04 if rank == 1 else 0.06)
        if shapes:
            lakes.append([name, rank, shapes])
            if name and rank <= 2:
                label = geometry.representative_point()
                labels.append(["lake", name, round(label.x, DIGITS), round(label.y, DIGITS), rank])

    city_candidates = []
    for feature in feature_data("ne_10m_populated_places_simple"):
        properties = feature["properties"]
        geometry = feature.get("geometry")
        if not geometry or geometry["type"] != "Point":
            continue
        capital = properties.get("adm0cap") == 1
        source_name = properties.get("name")
        if not capital and source_name not in WORLD_CITIES:
            continue
        longitude, latitude = geometry["coordinates"][:2]
        name = WORLD_CITIES.get(source_name) or CN_CITIES.get(source_name) or source_name
        if not name:
            continue
        rank = 3 if source_name in WORLD_CITIES or name in CHINA_MAJOR_CITIES else 4 if properties.get("scalerank", 10) <= 3 else 5
        city_candidates.append(["city", name, *point((longitude, latitude)), rank])
    labels.extend(sorted(city_candidates, key=lambda item: item[4]))

    seen_seas = {item[1] for item in labels if item[0] == "sea"} | {"南冰洋", "里海"}
    for feature in feature_data("ne_10m_geography_marine_polys"):
        properties = feature["properties"]
        if properties.get("featurecla") not in {"sea", "ocean", "bay", "gulf"}:
            continue
        if properties.get("scalerank", 99) > 3:
            continue
        name = simplified_name(properties.get("name_zh")) or properties.get("name")
        if not name or name in seen_seas or not feature.get("geometry"):
            continue
        center = shape(feature["geometry"]).representative_point()
        rank = 1 if properties.get("featurecla") == "ocean" else 3 if properties.get("scalerank", 99) <= 1 else 4
        labels.append(["sea", name, *point(center.coords[0]), rank])
        seen_seas.add(name)

    return {
        "extent": [-180, -90, 180, 90],
        "land": land,
        "coast": coastline,
        "borders": borders,
        "admin": [],
        "rivers": sorted(rivers, key=lambda item: item[1]),
        "lakes": lakes,
        "labels": labels,
        "metadata": {
            "source": "Natural Earth vector 5.1.2; 1:50m land, administrative borders, rivers and lakes; 1:10m world-city and physical-region points",
            "crs": "OGC:CRS84 (WGS84 longitude, latitude)",
            "license": "Public domain",
            "notes": "The global overview intentionally uses 1:50m geometry. The China region is supplied separately at 1:10m scale.",
        },
    }


def save(name, region, data):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    data["labels"] = [[name, x, y, rank, kind] for kind, name, x, y, rank in data["labels"]]
    content = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    wrapper = (
        "/* Natural Earth 5.1.2, public-domain source data. WGS84 [longitude, latitude]. "
        "Generated by tools/build-atlas-geodata.py. */\n"
        "window.TRAVEL_ATLAS_REGIONS ??= {};\n"
        f"window.TRAVEL_ATLAS_REGIONS.{region} = {content};\n"
    )
    target = OUTPUT / name
    target.write_text(wrapper, encoding="utf-8")
    print(
        f"{target.relative_to(ROOT)}  {target.stat().st_size:,} bytes  "
        f"land={len(data['land']):,} borders={len(data['borders']):,} "
        f"rivers={len(data['rivers']):,} lakes={len(data['lakes']):,} "
        f"labels={len(data['labels']):,}"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--china-only", action="store_true")
    args = parser.parse_args()
    save("china.js", "china", china_data())
    if not args.china_only:
        save("world.js", "world", world_data())


if __name__ == "__main__":
    main()
