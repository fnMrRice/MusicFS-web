# Web 测试

在 Web 仓库根目录执行 `npm ci` 后，按要验证的行为选择命令。

| 命令 | 验证范围 |
| --- | --- |
| `npm test` | 运行 Vitest 单元测试，覆盖 API 响应、分页、曲库状态、播放队列与音频处理逻辑。 |
| `npm run test:perf` | 用合成曲库单独运行状态层性能和压力测试。 |
| `npm run build` | 检查源码和测试的 TypeScript 类型，生成浏览器测试需要的 `dist/`。 |
| `npm run test:e2e` | 使用 Playwright 在 Microsoft Edge 中运行界面测试和服务端联调。 |

## 大曲库性能与压力测试

在 Web 仓库根目录执行 `npm run test:perf`。用例在 Node.js 中生成曲目、模拟异步 API，无需启动 Server、浏览器或准备媒体。默认单元测试不运行这组用例。

| 场景 | 规模 | 验收条件 |
| --- | --- | --- |
| `pagination` | 1 万和 5 万行，每页 100 行，每次并发触发 8 次续页 | 每页只读取一次，跨页重复项保留原位置并更新标题，最终数量与末项正确。 |
| `favorites` | 一次收藏 2,000 和 10,000 首曲目 | 每首只写一次，峰值为 4 个在途请求，状态通知不超过 3 次，队列清空且收藏完整。 |
| `shuffle` | 1 万和 10 万首队列，各随机切歌 200 次 | 使用固定种子，逐次确认切到其他歌曲，保留完整回退历史。 |

每项先预热一轮，再重建状态测量五轮，输出数据规模 `size` 和耗时中位数 `elapsedMs`。计时从数据准备完成后开始，随机切歌还排除了队列初始化。收藏用例的 `peak` 是模拟接口同时等待响应的调用数，`notifications` 是收藏状态订阅者收到的通知次数。

耗时包含运行时调度和垃圾回收，不涵盖网络、服务端写入、浏览器绘制或音频解码。比较版本时使用同一台机器和相同的 Node.js 版本。耗时仅供比较，验收以表中的行为和计数为准。

可用 `npm run test:perf -- -t shuffle` 单测随机切歌。跨页全选、失败重试及写入中清空选择的界面行为由 `npm run test:e2e -- track-selection.spec.ts` 单独验证，参见[曲目分页与选择](../docs/pagination.md)。

## 浏览器测试

先安装 Microsoft Edge，再运行 `npm run build`。全量测试还需要与 Web 同级的 [MusicFS Server](https://github.com/fnMrRice/MusicFS-server)、服务端要求的 Go 工具链，以及 FFmpeg 和 ffprobe。将 `MUSICFS_E2E_FFMPEG` 和 `MUSICFS_E2E_FFPROBE` 分别设为两个可执行文件的绝对路径。

```sh
npm run test:e2e
```

要单独运行一组用例，可将测试文件名传给 Playwright。

- `npm run test:e2e -- categories-mock.spec.ts` 使用模拟 API 验证分类浏览、专辑视图切换与曲目封面。
- `npm run test:e2e -- cd-discs.spec.ts cd-album-editor.spec.ts` 验证[多碟 CD](../docs/works.md#cd-分碟与播放)的手动增删、路径绑定与解绑、清空冲突、自动配置、封面与播放。使用模拟 API 和合成 WAV。
- `npm run test:e2e -- work-packages-real.spec.ts -g multi-disc` 使用 Go 构建隔离的 Server 和本地来源插件，验证两张碟同名音频的识别、编辑、导入和重启后播放。可用 `MUSICFS_E2E_SERVER_SOURCE` 指定 Server 源码目录，默认使用同级的 `server/`。
- `npm run test:e2e -- cd-cue-real.spec.ts` 需要同样的服务端源码，以及前述 FFmpeg 和 ffprobe。使用单份双频率合成 WAV 和 CUE，在真实服务上关闭淡变，验证[无缝连续播放](../docs/works.md#cue-连续播放)、曲内定位、切歌、模式变更和刷新恢复。探针在分界前后各 400 毫秒内每 25 毫秒采样解码信号，同时检查媒体元素、播放时钟、播放事件和会话数量。
- `npm run test:e2e -- track-fades-real.spec.ts local-dsp-transitions.spec.ts` 在同一环境验证[切歌淡出淡入](../docs/dsp-settings.md#切歌淡出淡入)。真实服务用两份合成 WAV 播放三首不同频率的曲目，每 20 毫秒采样浏览器输出，检查首次播放、同流 CUE 分界、跨文件和队尾的音量变化，确认后一文件在前一文件结束后才请求。模拟服务补充手动切歌、暂停、定位、延迟加载和取消切歌。验证范围为浏览器解码输出。
- `npm run test:e2e -- ncm.spec.ts` 启动隔离的 Server 与插件，以合成 NCM 文件验证扫描、播放和错误处理。

联调用例使用临时凭据、独立数据目录和[合成媒体样本](fixtures/README.md)。Playwright 报告与媒体检测结果保存在 `test-results/`。
