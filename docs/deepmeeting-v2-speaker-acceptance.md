# V2.0 第一批 · 发言人确认与免费总结验收

2026-12-20，接续 f61295b。覆盖 08、09 的登录会议路径，沿用当前访问和付费规则。

## 行为与限制

- 转写质量检查通过后，按账号偏好决定是否等待。默认仅异常时确认。没有已确认姓名的发言人视为有疑问，因此新会议可能需要逐一查看所有人。自动生成不采用候选。没有区分发言人的结果直接生成。
- 候选来自中英文自我介绍或名单中的称呼及紧随的应答，可能误判，始终需要用户采用。支持回听最多约 8 秒、手填和保留编号。没有建立或检索声纹。
- 输入暂存于当前标签页的 sessionStorage，刷新可恢复。「稍后确认」成功后才在服务器保存，其他设备可继续。旧版本提交返回 409。生成失败后重试复用当前转写和姓名。
- 登录会议在现有纪要流程中增加一次总结模型请求，复用同一份证据。总结请求单独失败时保留纪要，可通过更新会议纪要重新生成。访客维持原流程。未开放新配额、专业体验或计费。预览进入等待核名时记录当日使用，生成完成才开始计算预览有效期。
- 预览在合并语句前过滤越界片段。总结只解析能匹配原文的来源编号。原音频过期后保留时间文字。音频下载与回放继续使用原有接口，本次未针对媒体字节范围做额外权限验证。
- 工作台偏好提供 13 种语言，核名与结果沿用现有中英文页面。完整阅读器、逐字稿单段改派、私人笔记等留到后续阶段。

## 复测

使用 Node 22、Chrome 和 ffprobe。仅在独立工作区执行，确保没有本地环境文件覆盖测试库，不启动常驻 worker。两个终端共用下列环境变量，数据库应为本次测试专用的新文件。

```sh
export DATABASE_URL=file:/private/tmp/dmv2-speakers-1220.db
export NEXTAUTH_URL=http://localhost:4192
export NEXTAUTH_SECRET=isolated-local-workspace-test
export CHROME_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
```

```sh
touch "${DATABASE_URL#file:}"
node_modules/.bin/prisma migrate deploy
node_modules/.bin/prisma generate
npm test
npm run lint
node_modules/.bin/tsc --noEmit
npm run build
node_modules/.bin/next start -H 127.0.0.1 -p 4192
```

另一终端运行 `node --import tsx scripts/browser-speaker-review.mjs`。脚本会创建一次性账号、会话和测试录音，直接驱动 worker，模拟 AssemblyAI 和 OpenAI。核名与结果各检查 320、390、768、1440 px 的浅深色布局。

## 验收结果

- 37 项单测通过，静态检查、类型检查与构建通过。嵌套工作树仍有 Next.js 多个锁文件的提示。
- Chrome 通过真实上传、回听、采用建议、刷新恢复、跨页暂存、工作台和资料库返回、拒绝异账号和旧版本、禁止绕过确认、模拟生成失败及重试。重试后转写请求仍为一次，保留短发言人的编号。
- 验证总结复制、无效来源剔除、时间戳定位、自动生成、预览范围和过期隐藏、访客跳过核名及额外总结请求。预览边界用人为缩短的测试数据验证，不涉及支付。
- 未验证真实语音识别、模型事实准确率、真实支付或邮件投递。未部署。
