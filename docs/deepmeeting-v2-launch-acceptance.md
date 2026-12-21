# DeepMeeting V2.0 首发验收记录

2026-12-21 · 基线为 staging 的 5c74a67，开发分支为 feature/v2-launch-readiness。编号沿用[交付文档](deepmeeting-development-v2.0.md)。下列新增功能在本地生产构建验收，尚未部署。

| 范围 | 已验证 | 后续验收 |
| --- | --- | --- |
| 03 登录 | 13 语表单、验证码邮件、本地 SMTP 收件、登录后返回资料库，52 组布局 | 在新版本 Staging 复测真实邮件送达 |
| 08、10–12 阅读器 | 点击发言人后快速输入、整场改名、单段改派、冲突保护、离线笔记重试与隐私隔离 | 真机输入法及读屏 |
| 14 导出 | 13 语、四档屏宽及浅深外观共 104 组。下载并解析 Word 五章、中文字体、表格和页脚。编辑导出副本后验证 PDF 响应及预览、Word 副本和原稿隔离。行动事项表 CSV 下载及格式记忆 | Linux 镜像中的 Chromium、实际办公软件分页、长文档和多文件导出 |
| 20、39 资料库 | 文件夹归类、标签去重与搜索、筛选、回收站、跨账号隔离、104 组布局 | 多设备同步和长列表 |
| 23 设置 | 姓名保存与刷新、只读邮箱、正文 16/18/20 px、分享默认有效期、账号时区与自动恢复、非法值及跨账号拒绝、页脚语言同步、设置页 104 组布局 | 头像上传、登录方式管理、真机阅读体验 |
| 04、29 录音 | 模拟麦克风中断、备用设备、暂停期间不切换、恢复、离线上传和 WAV 时长 | iOS 和 Android 真机中断 |
| 15–19、43–45 分享 | 13 语分享者与受邀人各 104 组布局，本地 SMTP 验证身份、通知、过期和一次性验证码。验证阅读字号隔离、1/7/30 天选择、更新保留到期时间、撤销和权限收回 | 真实受邀邮箱、已部署版本复核 |
| 24–27、37–38 权益 | 隔离支付回调、单次核销、补时、并发额度、分文件结算、失败后按来源恢复 | 测试商户联调及业务规则确认，未开启真实扣款或退款 |

## 复测说明

- 使用 Node 22、全新 SQLite 文件和本地测试身份。执行 Prisma 迁移与客户端生成、npm test、npm run lint、tsc --noEmit、npm run build -- --webpack。
- 在 127.0.0.1 的 4192 端口启动 Next，使用 /private/tmp/dmv2-share- 开头的独立数据库。本地 SMTP 在 25292 端口，由 browser-share-access.mjs 启动，两个邮件服务器变量均指向该回环地址。仅在此进程中打开公开分享开关，按顺序运行 scripts 下的 browser-reader、browser-library、browser-workspace-smoke、browser-recording-recovery、browser-shares 和 browser-share-access 脚本。工作台与录音脚本需传入本地地址并指定 WORKSPACE_TEST_DB。
- 计费脚本各自使用新数据库，无独立 worker。按脚本文件头设置独立环境，运行 browser-account-usage、browser-pro-trial、browser-quota 和 browser-batch。后两项在本地 Next 进程预加载 quota-stripe-fixture.mjs。AI 处理和支付使用替身。
- 本次迁移增加可空的 User.timeZone 和按用户、会议隔离的 LibraryEntry。迁移 20261221000800_reading_share_preferences 为 User 增加 readingSize 和 shareDays，默认分别为 16 和 7。既有会议和分享不需要回填。上线前仍需检查数据库迁移、容器构建和实际站点。
