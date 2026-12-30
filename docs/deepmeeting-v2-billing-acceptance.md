# V2.0 付费与用量 · Stripe 测试模式

基线为 staging 的 10c3738。新增月订阅和点数包仅供隔离测试。已有单场付款和补充转写时长沿用各自的流程，不会因配置新商品而启用。

## 开启条件

先执行 20261231000100_test_billing 迁移，Web 与 worker 使用同一数据库。新购仅对已验证邮箱且已启用 TranscriptionQuota 的账号开放。沿用旧版访客付费预览时不展示新购入口。

| 配置 | 用途 |
|---|---|
| STRIPE_SECRET_KEY | 只接受 Stripe 测试密钥 |
| STRIPE_WEBHOOK_SECRET | 对应测试端点的签名密钥 |
| NEXTAUTH_URL | 当前应用的可信回跳地址 |
| DM_TEST_PLAN_CENTS、DM_TEST_PLAN_CREDITS | 每月欧分价格、当期点数 |
| DM_TEST_PACK_CENTS、DM_TEST_PACK_CREDITS | 单次欧分价格、一次发放点数 |
| DM_TEST_PORTAL_CONFIGURATION | Stripe 测试门户配置 ID，启用付款方式、发票、周期末取消。未配置时隐藏门户和月订阅，不影响独立点数包 |

价格和点数均为正整数，欧分价格至少 50。未配置的商品不展示。订单保存下单时的价格和权益，调整配置不会改写旧订单。不要把本地测试数值当作上线报价。

在 Stripe 测试环境把 checkout.session.completed、checkout.session.expired、invoice.paid、invoice.payment_failed、customer.subscription.updated、customer.subscription.deleted、charge.refunded 发送到 /api/stripe/webhook。保留已有的单场、转写和退款事件。按项目 Stripe SDK 版本配置端点，使用带 parent.subscription_details 的发票格式。

## 权益及异常处理

- 每个点数用于一场专业纪要，转写分钟单独计算。符合条件时先用免费体验。订阅点数按已付发票周期到期，单次点数包不设过期日。优先扣最早到期的余额。
- 回跳只触发服务端核对。以测试账号、订单、结账会话、已付发票、支付记录和实际金额匹配为准。发票和支付标识均唯一。未完成的同类订单复用结账会话。
- 提交生成时预留点数。完整五章写入成功后核销，失败时恢复点数和原简要总结。取消续费保留当期已付权益，欠费不新增点数。
- 全额退款停用该笔剩余点数。部分退款冻结对应发票的余额，不按金额比例自动换算。遇到待核对订单，按测试客户、原订单、发票与退款记录在 Stripe 测试后台逐一核对。已有会议内容不回收。没有自动裁决部分退款或争议款的功能。
- 退款发起沿用原有单场和转写失败流程。新订阅与点数包的资金退款由 Stripe 测试后台发起，应用同步其状态。

## 隔离验收记录

- Stripe 测试 API 创建两种 Checkout 会话、核对金额、重复请求复用、到期关闭。另用官方测试支付方式完成独立测试发票支付及全额退款。临时客户已清理。没有操作正式环境。
- 本地浏览器使用模拟 Stripe 传输和签名回调，覆盖双账号隔离、错误报价、无签名通知、重复事件、支付回跳、客户门户与发票链接、续订、欠费、取消、退款及点数到期。覆盖 13 种语言、4 种屏宽、浅深色共 104 组账单页布局。
- 测试库使用 /private/tmp/dm-quota-bill 开头的独立 SQLite 文件。NEXTAUTH_URL 使用本机回环地址。按 scripts/billing-stripe-fixture.mjs 中的隔离条件设置模拟密钥、虚拟签名密钥和门户 ID，配置测试月订阅和点数包。Web 启动时预加载该脚本，再以 node --import tsx scripts/browser-billing.mjs 执行。模拟传输只能用于本机。
- 另以独立测试库运行 browser-pro-trial、browser-quota、browser-account-usage 和 check-settlement。验证原体验的取消与恢复、转写差额、付款和退款回归。
- 尚未实测 Stripe 托管门户中的换卡与取消订阅，也未将外部 Stripe 通知发送到 staging。测试账户的门户配置需单独启用。

参考 [Stripe 订阅事件](https://docs.stripe.com/billing/subscriptions/webhooks)、[客户门户](https://docs.stripe.com/customer-management/integrate-customer-portal)和[自动化测试说明](https://docs.stripe.com/automated-testing)。
