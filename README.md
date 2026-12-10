# InkRead

> 在文字里，遇见每一个词。

仓库地址：<https://github.com/Jayden2453/InkRead>

InkRead 是一款为小说阅读而生的 Windows 桌面阅读器。导入小说后，用鼠标选中任意单词、短语或句子，DeepSeek 会结合上下文给出词典级的中文解释。重点支持**日语**与**英语**，也可以自定义识别语言。

![阅读界面](screenshots/ui-reader.png)

## 功能

- **多格式导入**：EPUB、TXT、DOCX、PPTX、PDF、HTML、Markdown、RTF；`.edup` 会按 EPUB 解析。
- **鼠标选词翻译**：选中即译，或切换为双击翻译；也可按 `Alt + T` 翻译当前选中内容。
- **DeepSeek 驱动**：调用 DeepSeek Chat Completions API，输出原词、读音/音标、词性、结合上下文的释义、语感说明与例句。
- **自定义语言**：自动检测，或手动指定英语、日语、中文、韩语、法语、德语、西班牙语、俄语以及任意自定义语言。
- **上下文理解**：默认把选中词所在的句子一并发送，让释义更贴合当前情节。
- **生词本**：一键收藏，支持搜索与导出 CSV。
- **本地缓存**：相同内容不重复消耗 API 额度。
- **双阅读模式**：整页翻页，像纸质书一样按页阅读；或切换为连续滚动，用滚轮一直向下。
- **可自定义翻页键**：默认 `←` / `→`，在设置中点击按键框后可直接录制任意组合键，如 `Ctrl + Alt + ←`。
- **背景图片**：可选择任意本地图片作为阅读背景，并调节背景浓度；图片只保存在本机。
- **阅读体验**：纸张 / 护眼 / 夜读三种主题，可调字号、行距、版心宽度与字体；自动记住章节、页码与阅读进度。
- **简约图标**：统一的细线图标、书页式页脚与页码，界面更安静、工整。
- **书架管理**：拖拽导入、搜索、删除，启动时继续上一次阅读。
- **完全本地安装**：打包后自带运行环境，无需安装 Node.js 或 Python。

![选词翻译](screenshots/ui-translation.png)

![阅读方式与快捷键设置](screenshots/ui-settings-reading.png)

## 安装 / 运行

### 使用打包好的版本（推荐）

在 `release/` 目录中：

- `InkRead-1.0.0-x64.exe`：安装版，按向导安装后从桌面或开始菜单启动。
- `InkRead-Portable-1.0.0.exe`：免安装版，双击即可运行。

> 应用没有购买代码签名证书，Windows SmartScreen 可能提示“未知发布者”。点击“更多信息 → 仍要运行”即可。

### 从源码运行

需要 Node.js 20 或更高版本。

```powershell
npm install
npm start
```

## 配置 DeepSeek

1. 打开 [DeepSeek 开放平台](https://platform.deepseek.com)，注册并创建 API Key。
2. 在 InkRead 中点击左下角「设置 → 翻译服务」。
3. 填入 API Key，点击「测试连接」确认可用，然后保存。
4. Base URL 默认 `https://api.deepseek.com`，模型默认 `deepseek-chat`。
   - 如果使用兼容 DeepSeek 协议的其他服务，可以修改 Base URL 和模型名。
   - `deepseek-reasoner` 也可以使用，但响应会慢一些。

API Key 仅保存在本机用户数据目录中，不会上传到 DeepSeek 以外的任何地方。翻译请求直接从本机发往你配置的接口。

## 使用

1. 点击「导入书籍」，或直接把文件拖进窗口。
2. 在书架中打开一本书。
3. 用鼠标选中一个词或短句。默认松开鼠标后自动翻译。
4. 在弹窗中可以：
   - 点击喇叭朗读；
   - 复制释义；
   - 点击「收藏」加入生词本；
   - 点击「重译」重新请求。
5. 用左下角「设置 → 阅读体验」切换阅读方式：
   - **翻页**：整页排版，底部显示页码，可用页脚箭头、顶部箭头、滚轮或快捷键翻页；
   - **滚动**：像网页一样连续向下阅读，快捷键一次滚动一屏。
6. 翻页快捷键默认是 `←` 和 `→`。点击设置里的按键框，直接按下新的组合键即可录制；按 Esc 取消，点击「恢复默认」还原。
7. 左下角「生词本」可以搜索、删除、导出 CSV。
8. 设置中可以调整触发方式、源语言、目标语言、主题与排版。

### 自定义阅读背景

1. 打开「设置 → 阅读体验 → 阅读背景」。
2. 点击「选择图片」，支持 PNG、JPG、WEBP、GIF、BMP、AVIF。
3. 拖动「背景浓度」滑块调整图片明显程度，建议 15%–35%。
4. 点击「保存设置」后生效；选择「移除」可恢复主题背景。

图片会复制到本机数据目录，原图移动或删除不会影响显示。

### 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `←` / `→` | 上一页 / 下一页（可在设置中改为任意组合键） |
| `Alt + T` | 翻译当前选中的内容 |
| `Ctrl + O` | 导入书籍 |
| `Esc` | 关闭弹窗 / 取消快捷键录制 |
| `Ctrl + +` / `Ctrl + -` | 放大 / 缩小正文字号 |

## 支持格式与说明

| 格式 | 支持情况 |
| --- | --- |
| EPUB / EDUP | 解析目录、章节标题与正文；自动合并「标题页 + 正文页」结构，过滤目录页；图片与自定义 CSS 会被忽略，以统一排版显示 |
| TXT | 自动识别 UTF-8 / GBK / Big5 / Shift_JIS 等编码，并按「第 X 章 / Chapter X」分章 |
| DOCX | 提取全部正文，按标题分章 |
| PPTX | 每张幻灯片作为一章 |
| PDF | 提取文字层并分页；**扫描版 PDF 需要先 OCR** |
| HTML / Markdown | 提取正文，按标题分章 |
| RTF | 提取基本正文 |
| DOC / PPT | 旧版二进制格式不支持，请先另存为 DOCX / PPTX |

单个文件上限 200 MB。小说正文会复制到应用的数据目录，原文件移动或删除不影响阅读。

> 已导入的旧书如果章节显示不正确，请从书架删除后重新导入一次，新版会使用改进后的章节合并逻辑重新解析。

## 常见问题

**提示“还没有填写 API Key”**

进入「设置 → 翻译服务」填写密钥并保存。可以先用「测试连接」确认。

**提示余额不足**

DeepSeek 按 token 计费。请到开放平台充值后再试。相同内容会优先使用本地缓存，不重复扣费。

**翻译很慢或失败**

检查网络是否能访问 DeepSeek。若使用代理，请确认系统代理对桌面应用生效。也可以稍后重试。

**PDF 打开后没有文字**

该 PDF 可能是扫描图片，需要先用 OCR 工具（如 Adobe Acrobat、ABBYY FineReader）转换为可搜索 PDF。

**日语双击选词不准确**

浏览器对中日文的“词”边界判断有限，建议用鼠标拖动选中，或切换到「选中即译」。

## 数据与隐私

所有书籍、阅读进度、生词本与设置都保存在：

```
%APPDATA%\InkRead\data
```

- 设置：`config.json`（含 API Key，请勿分享该文件）
- 书架：`library.json`
- 书籍正文：`books/`
- 生词本：`vocab.json`
- 翻译缓存：`cache.json`
- 自定义背景：`backgrounds/`

在「设置 → 关于」中可以打开数据目录或清空翻译缓存。卸载应用默认不会删除这些数据，需要时可手动删除该目录。

## 开发与打包

```powershell
npm test             # 运行解析器、翻译与存储测试
npm run screenshot   # 生成界面截图（使用本地模拟 API）
npm run build        # 生成 Windows 安装版与免安装版
```

打包使用 electron-builder。若 Electron / NSIS 下载缓慢，可设置镜像：

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run build
```

## 目录结构

```
main.js                 Electron 主进程、IPC、导入与打包入口
preload.js              安全的渲染进程桥接
src/lib/parsers.js      多格式解析
src/lib/deepseek.js     DeepSeek 翻译、提示词、缓存与错误处理
src/lib/store.js        本地配置、书架、生词本与缓存
src/renderer/           界面（HTML / CSS / 原生 JS）
test/                   自动化测试
```

## 许可

MIT。仅供个人阅读与学习使用。翻译内容由 DeepSeek 生成，可能存在误差，请结合上下文判断。
