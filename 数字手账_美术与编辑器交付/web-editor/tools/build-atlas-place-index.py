"""Build a lightweight Chinese place-name index from GeoNames' CC BY data."""

import json
import re
import sys
from pathlib import Path
from zipfile import ZipFile


CATEGORIES = {
    "ADM3": "区县", "ADM4": "乡镇",
    "MT": "山峰", "MTS": "山脉", "PK": "山峰", "HLL": "山丘",
    "CNYN": "峡谷", "LK": "湖泊", "RESN": "自然保护区", "RSV": "水库", "PRK": "公园",
    "RES": "保护区", "ISL": "岛屿",
    "FLLS": "瀑布", "STM": "河流", "RVN": "河谷", "SPRNG": "泉",
    "CAVE": "洞穴", "TMPL": "寺庙", "HSTS": "历史遗址", "MUS": "博物馆",
    "MNMT": "纪念地", "ARCH": "历史遗迹", "AMTH": "古迹",
    "PPLA2": "城市", "PPLA3": "城市", "PPLA4": "城市",
    "PPL": "村庄", "PPLL": "村庄",
}
CHINESE = re.compile(r"[\u3400-\u9fff·・]{2,32}")
DISPLAY_SUFFIXES = ("自治区", "自治州", "特别行政区", "地区", "市", "县", "区", "旗")


def han_names(row):
    return list(dict.fromkeys(
        name for name in [row[1], *row[3].split(",")] if CHINESE.fullmatch(name)
    ))


def display_name(names, suffixes):
    return next((name for name in names if name.endswith(suffixes)), names[0])


def build(archive):
    provinces = {}
    cities = {}
    entries = []
    with ZipFile(archive) as source:
        with source.open("CN.txt") as records:
            for raw in records:
                row = raw.decode("utf-8").rstrip("\r\n").split("\t")
                feature = row[7]
                names = han_names(row)
                if feature == "ADM1" and names:
                    provinces[row[10]] = display_name(names, ("省", "市", "自治区", "特别行政区"))
                elif feature in {"ADM2", "PPLA2"} and names:
                    cities[row[10], row[11]] = display_name(names, DISPLAY_SUFFIXES)
                elif feature in CATEGORIES and names:
                    population = int(row[14] or "0")
                    if feature == "PPL" and population < 200:
                        continue
                    preferred = display_name(names, DISPLAY_SUFFIXES)
                    entries.append({
                        "name": preferred,
                        "names": names,
                        "lon": round(float(row[5]), 5),
                        "lat": round(float(row[4]), 5),
                        "provinceCode": row[10],
                        "cityCode": row[11],
                        "feature": feature,
                        "population": population,
                    })
    for entry in entries:
        entry["province"] = provinces.get(entry["provinceCode"], "")
        entry["city"] = cities.get((entry["provinceCode"], entry["cityCode"]), "")
        entry["category"] = CATEGORIES[entry.pop("feature")]
        del entry["provinceCode"]
        del entry["cityCode"]
    entries.sort(key=lambda row: (row["name"], row["province"], row["city"], -row["population"]))
    buckets = {}
    for entry in entries:
        starts = {ord(name[0]) // 256 for name in entry["names"]}
        row = [
            entry["name"], entry["lon"], entry["lat"], entry["province"], entry["city"], entry["category"],
            [name for name in entry["names"] if name != entry["name"]],
        ]
        for initial in starts:
            bucket = f"{initial:02x}"
            buckets.setdefault(bucket, []).append(row)
    return buckets


if __name__ == "__main__":
    records = build(sys.argv[1])
    folder = Path(__file__).resolve().parents[1] / "assets" / "atlas" / "place-index"
    folder.mkdir(exist_ok=True)
    for previous in folder.glob("*.json"):
        if previous.stem not in records:
            previous.unlink()
    for bucket, entries in records.items():
        (folder / f"{bucket}.json").write_text(
            json.dumps(entries, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
        )
    size = sum(path.stat().st_size for path in folder.glob("*.json"))
    print(f"{sum(map(len, records.values())):,} searchable entries · {len(records)} buckets · {size / 1_000_000:.2f} MB")
