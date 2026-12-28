# MusicFS Web

简体中文 · [English](docs/README.en.md)

MusicFS 的浏览器播放器。连接自己的 MusicFS Server 后，可以按歌手、专辑、流派或文件夹浏览音乐，整理歌单和收藏，并在切换页面时继续播放。

![深色主题下的曲目列表，底部播放器正在播放示例曲目《清晨的渡口》](docs/screenshots/library.png)

*截图使用演示曲库，曲名、音频和封面均为示例。*

## 播放第一首曲目

1. 启动 MusicFS Server 并打开它提供的 Web 地址，用服务端配置的登录令牌（服务端环境变量 `MUSICFS_ACCESS_TOKEN`）登录。[服务端运行指南](https://github.com/fnMrRice/MusicFS-server/blob/main/docs/operations/running.md)
2. 在「设置 → 音乐源」选择「添加本地目录」，勾选**服务器上的音乐文件夹**，点击「添加所选目录」。保存后会自动扫描。
3. 打开「作品库 → 曲目列表」，点击曲名播放。底栏可调整进度和音量，也能打开队列。已配置相应服务端插件的实例还可播放本地 NCM 文件。[NCM 配置](https://github.com/fnMrRice/MusicFS-server/blob/main/docs/playback/ncm.md)

在「设置 → 音效与输出」中可试听十段均衡器、增益、压缩和混响。保存后的音效按浏览器和服务地址保存。[音效与输出设置](docs/dsp-settings.md)

<details>
<summary>查看十段均衡器截图</summary>

![浅色主题下的本地均衡器，已选用摇滚预设](docs/screenshots/equalizer.png)

</details>

## 歌曲评论

在「设置 → 音乐源」登录网易云音乐或 QQ 音乐。点击播放栏的「评论」，可在「热门」和「最新」之间切换。右上角可以切换同一曲目已关联、支持评论的来源。在线曲目菜单也提供「查看评论」。QQ 音乐暂不支持播放和入库，可在搜索结果中直接点击「查看评论」。

如果其他已登录的来源支持曲目搜索和评论，点击「搜索其他版本」，按需修改预填的歌名，再点击「搜索」。核对歌手、专辑后选择曲目即可切换评论区。手选版本仅在当前面板有效，播放和曲库关联保持不变。

输入框旁显示发布账号的头像和名字。可直接写评论，也可以点某条评论下的「回复」。按「发送」或 Ctrl / ⌘ + Enter 提交，成功后自动查看最新列表。若提示发送结果未知，请先刷新核对。切换曲目或评论来源时会清空草稿。读写能力取决于来源、账号和服务端设置，QQ 音乐评论仍需真实账号验收。

<details>
<summary>查看切换评论区和回复评论的示例截图（模拟数据）</summary>

| 搜索其他版本 | 查看 QQ 音乐评论 |
| --- | --- |
| ![搜索 QQ 音乐中的歌曲版本](docs/screenshots/comment-search.png) | ![选中现场版并核对发布账号](docs/screenshots/qq-comments.png) |

![在网易云评论区查看引用并以当前账号回复，使用本地模拟数据](docs/screenshots/comments.png)

</details>

## 本地开发

使用 Node.js 26.3.1 和 npm 11.16.0，在 Web 仓库根目录启动开发服务。

```sh
npm ci
npm run dev
```

打开 `http://127.0.0.1:5173`。Vite 默认将 `/api` 代理至 `http://127.0.0.1:8080`。在 Server 的 `allowedOrigins` 中加入开发页面地址。若 Server 使用其他地址，请在运行 Vite 前设置 `MUSICFS_DEV_SERVER`。

```sh
npm test
npm run build
```

构建会执行 TypeScript 类型检查并生成 `dist/`。可使用 Server 的 `--web-root` 托管该目录，或将静态文件和 `/api` 部署在同一来源。

`npm run test:perf` 使用合成曲库测试分页、多选收藏和随机切歌。指标说明与浏览器集成测试的运行方法见[测试指南](tests/README.md)。

本项目几乎完全由 AI 生成。[许可证](LICENSE)
