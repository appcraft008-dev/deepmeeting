# 单场专业纪要

仅在 Stripe 测试环境使用。Web 服务需配置 STRIPE_SECRET_KEY（sk_test_）、STRIPE_WEBHOOK_SECRET、可信的 NEXTAUTH_URL 及 DM_TEST_SINGLE_PRO_CENTS（欧分，显式填写 0 或 50 至 99999999 的整数），并关闭旧版整场付费。未配置有效报价时隐藏新购买入口。已有订单可继续核对，失败重试不依赖新报价。

沿用 MeetingCheckout 和会议状态，无新增迁移。仅对所有者的完整免费会议报价。优先使用可用体验及点数。确认订单后只进入纪要队列，不重跑转写。监听 checkout.session.completed、checkout.session.expired 及异步成功和失败事件。签名回调与付款返回均可核对，按会话仅入账一次。生成不完整时保留简要总结与已付款资格，可免费重试。没有新增自动退款流程。

## 本地验收

使用迁移完毕的 file:/private/tmp/dm-quota-bill85.db、独立 NEXTAUTH_SECRET、NEXTAUTH_URL=http://127.0.0.1:4284、CHROME_BIN，以及仅用于夹具的 STRIPE_SECRET_KEY=sk_test_isolated_fixture、STRIPE_WEBHOOK_SECRET=whsec_isolated、DM_TEST_SINGLE_PRO_CENTS=427。分别设置为 427 和 0 运行正价及零金额测试。零金额也必须完成 Stripe Checkout，服务端核对订单金额和完成状态后才生成纪要。仅零金额接受 no_payment_required。构建后在相同环境运行以下命令，第二行在单独终端执行。

```sh
node --import=./scripts/billing-stripe-fixture.mjs node_modules/next/dist/bin/next start -H 127.0.0.1 -p 4284
node --import tsx scripts/browser-single-pro.mjs
```

可在合入自动开通功能的本地测试分支开启 DM_ENTITLEMENTS_ENABLED=true，联合验证既有会话与单场购买。使用真实 Chrome、应用、SQLite 与签名校验，Stripe 网络和模型返回使用本地夹具。部署后另行核验托管结账页和 Stripe 真实测试事件。
