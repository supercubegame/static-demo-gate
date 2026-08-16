# static-demo-gate

一个静态页面 Demo，但重点不在页面：**先搭能返回退出码的验证闸门，再写功能。**

## 跑起来

零依赖，不需要 `npm install`（Node 20+）。

```bash
npm run build    # src -> dist，注入构建戳，生成带摘要的清单
npm run verify   # 验证闸门：通过 exit 0，失败 exit 1
```

`npm run verify` 会自己先跑一次构建，逐项打印结果，并把同一份报告写进 `verify.log`。

## CI

每次 push 与 PR 都会跑闸门，然后把逐项结果**回写成评论**（有 PR 写 PR 评论，没有 PR 写 commit 评论，同一条评论反复更新不刷屏）。

之后还有一个独立的 `attest` job，回头去 API 上确认那条评论**真的出现了**,一个绿的闸门如果送不出结论，等于没跑。

## 规矩

见 `AGENTS.md`（与 `CLAUDE.md` 逐字相同）：铁律、耦合参数、沉默通道、以及一节诚实的「测不出来的」。
