# DeepMeeting 产品设计

**把复杂性留给系统，把简单性留给用户。**

从[开发交付文档](deepmeeting-development-v2.0.md)开始。页面结构和交互流程以[产品架构 V2.0](deepmeeting-product-architecture-v2.0.md)为准。

[全站设计总览](deepmeeting-design-review.html) 收录 45 个场景。参阅[设计规范](deepmeeting-design-system.md)和[逐项评审](deepmeeting-review-45.md)。在本地安装项目依赖后，用浏览器打开 [连续流程](deepmeeting-journey.html)、[生成失败](deepmeeting-journey.html#retry) 或 [录音中断](deepmeeting-journey.html#recovery) 原型。演示仅使用示例数据。

标志、品牌色和中英文口号见[《DeepMeeting 品牌视觉规范》](deepmeeting-brand.md)，其中包含定稿的 A2 声波 D 矢量文件。

[官网七屏交互原型](deepmeeting-website-preview.html) 可在浏览器中离线打开。价格与免费额度仅用于设计评审。

[V1.0 原版](deepmeeting-product-architecture-v1.0.md) 保留供历史对照。

默认路径是录音或上传 → 自动转写 → 仅在发言人身份有疑问时确认 → 阅读逐字稿和简要总结 → 按需生成正式纪要 → 修改、导出或分享。用户可在「设置 → AI 与模板 → 发言人管理」选择始终确认、仅异常时确认或自动生成。声纹记忆单独授权，默认关闭。

评审每个新增入口时，先问一句：它能帮用户省去哪一步？如果系统可以可靠地完成，就不增加必填项、提醒或确认步骤。

[竞品调研报告](deepmeeting-competitive-review-2026-12-18.md) 仅供研究参考，其中的建议不作为开发要求。
