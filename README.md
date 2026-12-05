# 旅途手记

[打开旅途手记](https://ningchangjiu-code.github.io/travel-journal-atlas/)

中国山河长卷和旅行手账创作台。独立手账和旧版足迹保存在当前浏览器。开启共创后，原手账使用同一个 ID 保存在共创服务上，并出现在两位创作者的手账架和对应地点。

在仓库根目录运行 `node serve.cjs` 启动本地预览。项目结构、美术资产和高德配置见 [编辑器说明](数字手账_美术与编辑器交付/web-editor/README.md)。

GitHub Actions 会将 `main` 分支的静态站点发布到 GitHub Pages。点击城市会在长卷上定位，继续放大或点击「查看街道地图」时按需加载 OpenFreeMap 的 OpenStreetMap 街道底图。启用高德地点搜索时，可将 `serve.cjs` 部署为 HTTPS 服务，服务环境变量 `ATLAS_SITE_ORIGIN` 设为 `https://ningchangjiu-code.github.io`，仓库变量 `ATLAS_AMAP_SERVICE_ORIGIN` 设为代理服务的 HTTPS 源地址。高德安全码由代理服务保存。

## 部署双人共创

本地运行 Node.js 24 或更新版本的 `node serve.cjs` 即可使用共创。网站开场提供「开始」和「登录 / 注册」。「开始」可以直接进入山河长卷，单人手账保存在当前浏览器。两人先注册或登录。创建者从手账卡片、地点回忆或创作台选择「一起写」，输入对方登录时使用的账户名，点击一次即可核对账户并生成邀请链接、二维码和 16 位邀请码。只有指定账户可以登录并确认加入。收件人可以直接打开专属邀请链接，也可以在网站首页输入邀请码。每次生成邀请都会替换上一条邀请，链接和邀请码均在 24 小时后过期或在加入后失效。升级前发出的邀请需要重新生成。

公开站点需要为同一个 `serve.cjs` 配置 HTTPS 服务。在服务端将 `ATLAS_SITE_ORIGIN` 设为 GitHub Pages 的源地址，例如 `https://ningchangjiu-code.github.io`，并将 `ATLAS_DATA_DIR` 指向持久化磁盘目录。反向代理需要直通 `/api/collab/` 下的事件流，关闭响应缓冲并保留主机名。共创服务使用单个 Node 进程管理在线状态和租约，SQLite 保存账户和手账。请备份其数据库目录，服务重启后浏览器会重新连接。

在 GitHub 仓库变量中将 `ATLAS_COLLAB_SERVICE_ORIGIN` 设为服务的 HTTPS 源地址，再运行 Pages 发布流程。这个变量只包含公开服务地址。服务和静态站点使用同一版本的代码和素材目录。未配置时静态站点保留本地创作模式。

当前生产共创 API 由 systemd 管理，经 Nginx 转发至本机 Node 服务。配置见 [systemd 服务](deploy/travel-journal-atlas.service)和 [Nginx 路由](deploy/travel-journal-collab.nginx.conf)。SQLite 数据目录为 `/var/lib/travel-journal-atlas`，发布代码在 `/opt/travel-journal-atlas` 下按版本保留。 [共创 API 状态](https://www.qiuzheng.xyz/api/collab/config)

生产备份通过 [systemd 定时器](deploy/travel-journal-backup.timer)和[备份服务](deploy/travel-journal-backup.service)每天创建一次。使用 SQLite 在线备份接口，将通过完整性检查的独立数据库保存在本机 `/var/backups/travel-journal-atlas`，超过 2 天会在下一次备份时自动删除。可运行 `sudo systemctl start travel-journal-backup.service` 立即备份并清理过期快照。恢复演练应先将备份复制到隔离目录，用 `ATLAS_DATA_DIR` 指向该目录并以独立端口启动服务。备份与服务位于同一台主机。

可以运行 `node tools/verify-collaboration.cjs` 复测。测试需要可载入的 Playwright 和本机安装的 Chrome、Edge。也可以用 `ATLAS_PLAYWRIGHT_MODULE` 指定 Playwright 的安装路径。默认使用临时服务和独立数据库，覆盖从邀请到断线重连、冲突恢复和服务重启的流程。设置 `ATLAS_TEST_URL` 后，脚本会在指定站点创建测试账户和手账并验证公开站点的协作流程。

地点搜索使用按需加载的 [GeoNames](https://www.geonames.org/) 中文地名索引。部分景区、山峰及村庄的位置来自 [OpenStreetMap](https://www.openstreetmap.org/copyright)。索引缺少精确匹配时，通过 [Photon](https://photon.komoot.io/) 查找更多地点。GeoNames 数据以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 发布。更新索引可下载 [CN.zip](https://download.geonames.org/export/dump/CN.zip)，再运行编辑器目录下的 `tools/build-atlas-place-index.py` 并传入压缩包路径。
