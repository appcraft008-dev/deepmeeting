# 注册权益

在 Web 服务设置 DM_ENTITLEMENTS_ENABLED=true 开启发放。旧版整场付费开关 DEEPMEETING_PAYMENTS_ENABLED=true 时不发放。关闭发放后保留已有权益，不改历史会议，无需新迁移。

邮箱验证码、Google 验证登录及已有已验证会话首次访问时，按用户补齐每 UTC 月 300 分钟与一次最多 3600 秒的专业体验。已有自定义额度、补差费率、占用或已消费的体验保持原样。未设置补差价格时不提供超额购买。体验需主动选择，沿用生成成功才核销的流程。

本地验收使用 file:/private/tmp/dm-entitle84.db 等隔离迁移库、Loopback NEXTAUTH_URL 和独立 NEXTAUTH_SECRET，开启发放后启动应用，在同一环境执行 node --import tsx scripts/check-enrollment.mjs。脚本本地签发验证码，无外发邮件。
