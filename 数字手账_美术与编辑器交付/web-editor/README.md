# 旅途手记

在工作区根目录运行 `node serve.cjs`，然后打开 [本地预览](http://127.0.0.1:49182/)。服务读取工作区的 `.env.local`，也支持用环境变量 `ATLAS_ENV_FILE` 指定现有配置文件。

```powershell
$env:ATLAS_ENV_FILE = '你的高德配置文件路径/.env.local'
node serve.cjs
```

可直接打开 `web-editor/index.html` 浏览中国与世界底图。启动本地服务并配置 `NEXT_PUBLIC_AMAP_KEY` 和 `NEXT_PUBLIC_AMAP_SECURITY_CODE` 后，可使用高德街区地图、地点搜索和逆地理编码。安全码由服务代理读取。

中国模式默认展示山河长卷。全览优先标注省会、自治区首府、直辖市及港澳台主要城市，放大渐次显示其他城市，继续放大时进入高德地图。长卷按省份或区域聚合旅行足迹，具体地点在详细地图中显示。搜索结果主按钮直接开始写手账，定位按钮可先在地图查看附近地点。地图选点自动获取地址，也支持直接记录坐标。创作台第一次保存后点亮足迹，点击足迹可查看同一地点的所有手账。

## 项目结构

- `atlas-shell.tsx` 用 React 和 TypeScript 渲染页面和地点回忆，`atlas.js` 负责交互和本地数据接线。静态页面使用编译后的 `atlas-shell.js`。页面通过 `?place=地点ID` 定位回忆，`#journals` 打开手账架。
- `atlas-map.js` 管理地图相机和切换，`EXPLORATION` 配置了淡入范围和深入探索的缩放级别。`atlas-relief.js` 绘制已配准的中国原画。
- `atlas-amap.js` 使用高德 Web JS API 提供细节底图、按需 POI 搜索、地理编码和逆地理编码。手账关联位置统一用 WGS84 经纬度保存。
- `assets/atlas` 提供中国和全球地形、水系和地名。初始加载中国数据及全球地形预览，切换到世界或浏览中国以外范围时加载全球详细数据。
- `atlas-data.js` 用 IndexedDB 按条存储旅行与地点，照片在保存前缩放。旅行 ID 归属路线，地点 ID 关联手账。一处地点可以有多本手账。
- `journal.html` 使用现有创作台。地点、旅行日期和旅行 ID 保存在手账元数据中。独立手账写入 IndexedDB。开启共创后，同一篇手账迁移到服务端，地图按同一地点 ID 读取手账关系。页面通过 `?journal=手账ID` 打开。
- `journal-operations.js` 定义创作台和服务端共用的修改操作。`journal-collab.js` 接收实时事件，维护本机待同步操作，并按服务端版本安全重放。协作者收到更新后回传进度，创作台据此显示接收状态。
- 底图、实景照片与许可证见 [地图与照片来源](assets/travel/credits.html)。

## 编辑与重绘

在 `web-editor` 中运行 `pnpm install` 和 `pnpm build`，重新生成 React 页面。矢量数据与地名生成方式见 [地图地理数据来源](assets/atlas/geography-credits.html)。地形脚本的依赖和输入数据说明见 `build-atlas-relief.py` 的文件头。

```powershell
python build-atlas-relief.py all
python tools/build-atlas-artwork.py
python tools/build-atlas-panorama.py
```

中国首页以 `assets/atlas/artwork/china-painting-source.png` 的无字原画为主体。同目录的带字版本供人工辨认地貌。`china-registration.json` 记录原画像素与 WGS84 地标的对应、源图尺寸及主河道修补范围。程序以 53 个控制点配准原画，再按 `china-environment.json` 的画稿对应点加入外围远山与水墨，用地理岸线控制浅滩与潮纹。合成输出为独立的 `china-scroll.webp`，两张输入原画均保存在同一目录。世界视图加载独立的全球底图。浏览 [地图实验室](http://127.0.0.1:49182/map-lab/) 对照原始地形与长卷，或打开 [地图分层说明](map-lab/architecture.html) 查看数据来源。

## 参考模板与融合方案

| 原有能力 | 本站如何使用 |
| --- | --- |
| GitHub 模板用 Leaflet 和 CARTO 显示足迹，支持点选经纬度、标记、自带照片的地点条目、列表筛选和飞行定位 | 沿用选点、搜索、本地保存和镜头移动的交互，并使用本站基于到访顺序的旅行路线。 |
| 模板通过地点选择状态和经纬度协调地图、列表、详情与编辑视图 | 保留本站独立的 IndexedDB 足迹和手账模型，地图范围切换只移动相机。 |
| 原手账以模板、素材目录和分层工程 JSON 为核心，编辑器保存一份草稿 | 保留素材、格式和编辑操作，将草稿存储扩展为按手账 ID 保存。已有草稿会出现在手账架。 |
| 地图与编辑器各自有独立数据 | 新增旅行、地点和手账间的关系。路线由地点的到访日期决定，地点详情带着故事和照片进入编辑画布，返回时保持地点上下文。 |

[Footprint Atlas Template](https://github.com/pigwu/footprint-atlas-template)

独立手账保存在当前浏览器与网站地址下。直接打开文件和经由本地服务器访问产生各自的数据空间。共同手账在服务端自动保存，待提交的修改在本机暂存。重连发现同一处已有新版本时，可用「处理本机修改」导出暂存内容。手账可以在编辑器中下载 JSON 工程。

编辑器的素材编译和独立 HTML 导出方式见 [原编辑器交接说明](../HANDOFF.md)。
