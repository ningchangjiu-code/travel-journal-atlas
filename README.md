# 旅途手记

[打开旅途手记](https://ningchangjiu-code.github.io/travel-journal-atlas/)

中国山河长卷和旅行手账创作台。足迹和手账始终保存在当前网站地址对应的浏览器数据库中。

在仓库根目录运行 `node serve.cjs` 启动本地预览。项目结构、美术资产和高德配置见 [编辑器说明](数字手账_美术与编辑器交付/web-editor/README.md)。

GitHub Actions 会将 `main` 分支的静态站点发布到 GitHub Pages。点击城市会在长卷上定位，继续放大或点击「查看街道地图」时按需加载 OpenFreeMap 的 OpenStreetMap 街道底图。启用高德地点搜索时，可将 `serve.cjs` 部署为 HTTPS 服务，服务环境变量 `ATLAS_SITE_ORIGIN` 设为 `https://ningchangjiu-code.github.io`，仓库变量 `ATLAS_AMAP_SERVICE_ORIGIN` 设为代理服务的 HTTPS 源地址。高德安全码由代理服务保存。

地点搜索使用按需加载的 [GeoNames](https://www.geonames.org/) 中文地名索引。部分景区、山峰及村庄的位置来自 [OpenStreetMap](https://www.openstreetmap.org/copyright)。索引缺少精确匹配时，通过 [Photon](https://photon.komoot.io/) 查找更多地点。GeoNames 数据以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 发布。更新索引可下载 [CN.zip](https://download.geonames.org/export/dump/CN.zip)，再运行编辑器目录下的 `tools/build-atlas-place-index.py` 并传入压缩包路径。
