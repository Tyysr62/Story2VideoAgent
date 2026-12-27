# Windows 安装版

适用 Windows 10 / 11 x64。安装版沿用浏览器创作界面，携带 Node.js 22.23.4、生产依赖及 FFmpeg；使用者无需安装开发工具或部署模型。生成模型继续调用云端 API，合成使用随包 FFmpeg。

## 安装和配置

1. 运行 `Story2VideoAgent-0.3.2-win-x64-Setup.exe`，按当前用户安装，不要求管理员权限。
2. 从开始菜单启动 Story2VideoAgent。首次启动创建配置文件并在记事本打开，填写配置、保存，然后再次启动。
3. 程序选择可用本地端口并打开默认浏览器。重复启动会打开已有实例；关闭网页不会停止后台。

在配置中填写 `DEEPSEEK_API_KEY`、普通推理用途的 `OPENROUTER_API_KEY`。阿里云 OSS 用户还需设置 `MEDIA_STORAGE_PROVIDER=oss`，填写区域、外网端点、Bucket、AccessKey ID 和 Secret。配置字段与源码版相同，见 [配置示例](../.env.example) 和 [OSS 配置说明](../README.md#v2-视频素材传输阿里云-oss--s3-兼容对象存储)。安装包模板中的 `PORT=0` 表示自动选择端口；模板不包含任何现有凭据。

开始菜单提供三个入口：Story2VideoAgent、打开配置、停止服务。更改配置后，等待任务完成，先停止服务，再启动以加载新配置。有规划、角色图、首帧或视频生成任务时，停止请求会被拒绝，不强制结束这些任务。安装版真实模式缺少密钥时会提示配置，不自动改用演示结果。

## 数据位置与升级

| 内容 | 默认位置 |
| --- | --- |
| 程序文件 | `%LOCALAPPDATA%\Programs\Story2VideoAgent` |
| 本地配置 | `%LOCALAPPDATA%\Story2VideoAgent\.env.local` |
| 真实项目、生产库、素材 | `%LOCALAPPDATA%\Story2VideoAgent\data` |
| 独立演示数据 | `%LOCALAPPDATA%\Story2VideoAgent\demo` |
| 启动与服务日志 | `%LOCALAPPDATA%\Story2VideoAgent\logs\server.log` |

升级、卸载前使用“停止服务”。升级不覆盖用户配置，卸载保留用户目录，重新安装仍能使用原数据。若要备份，服务停止后复制整个用户目录；项目生产库 ZIP 则用于导出单个项目素材与记录。

源码版与安装版默认数据目录不同，安装不会自动迁移或附带本工作区的作品。需要使用现有数据时，先停止两边服务，在安装版本地配置中将 `STORY_AGENT_DATA_DIR` 设置为旧版真实数据目录的**绝对路径**，例如 `C:/.../story-agent/data/live`。同一数据目录不允许两个后台同时运行。也可在全部服务停止后，备份并复制旧数据目录的完整内容到安装版 `data`；不要只复制数据库而漏掉媒体文件。

启动器与后台分别持有实例锁，避免双击重复启动或启动器异常退出后同库恢复两次。真实/演示模式共用一个安装版配置目录时需要先停止再切换。

## 从源码重建

在 Windows x64 安装开发依赖、Go 1.23 或更新版本、Inno Setup 7 编译器。本次构建使用 Go 1.23.0、Inno Setup 7.1.1；编译器不是终端用户依赖。

```powershell
npm install
$env:ISCC_PATH = 'C:/path/to/InnoSetup/ISCC.exe'
npm run verify
npm run package:win -- --version 0.3.2
npm run test:package:win
```

输出目录 `release/windows-x64/` 包含安装文件和 SHA-256 校验文件。组装目录 `build/windows-x64/payload/` 包含原生启动器、运行时、编译后的后端、前端、生产依赖、空配置模板、第三方许可和 `manifest.json`。构建只复制明确列出的文件，拒绝携带开发工具和非空凭据模板，不复制 `.env.local`、`data/`、数据库或当前素材。构建缓存、安装文件和验收数据均被 Git 忽略。

安装/升级/卸载验收可执行：

```powershell
node packaging/smoke-install-windows.mjs --iscc $env:ISCC_PATH
```

该命令先确认没有已登记的正式安装，然后仅向仓库 `build/install-smoke/` 下新建的独立目录安装，使用独立配置、数据库与演示素材；生成一个仅供升级验收的 0.1.1 安装器，最终卸载测试副本。遇到已有安装会拒绝覆盖。验收全程不调用付费模型，结果保留在被忽略的测试目录。测试版本不会作为发行版本交付。

## 验证范围与分发

安装版验收覆盖真实 Windows 程序启动、受限 PATH 下的内置运行时、原生图片模块、SQLite、离线 Pi 工具调用、FFmpeg 音视频合成、配置读取、重复启动及数据保留。它不能代替真实模型生成质量与全新 Windows 虚拟机兼容性验证。

当前交付为未做代码签名的本地安装文件。程序与 npm 依赖许可位于安装目录 `licenses/` 及对应依赖目录，FFmpeg GPL 许可、确切版本和构建/源码来源一并保留；对外发行二进制前还需准备相应第三方源码与构建材料，不能仅凭此本地验收视为完成公开分发准备。Inno Setup 编译器不随应用分发。
