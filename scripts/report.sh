#!/usr/bin/env bash
# 把闸门结论回写到你读得到的地方。
# 两条通道都要通：有 PR 写 PR 评论，没 PR 写 commit 评论；两条都用同一个 marker 去重。
# 这一步不许静默失败：回写坏掉之后，「全绿」和「什么都读不到」长得一模一样。
set -euo pipefail

MARKER='<!-- gate-report:v1 -->'   # 耦合：与 attest.sh 里的 MARKER 必须逐字相同
REPO="${GITHUB_REPOSITORY:?}"
RUN_ID="${GITHUB_RUN_ID:?}"
SHA="${HEAD_SHA:?}"
SHORT="${SHA:0:7}"
OUTCOME="${GATE_OUTCOME:-unknown}"
EVENT="${GITHUB_EVENT_NAME:-unknown}"

if [ -f verify.log ]; then
  TAIL="$(tail -n 80 verify.log)"
else
  TAIL="verify.log 不存在：闸门没跑到写日志那一步（这条兜底正文本身就是证据）"
fi

BODY="$(cat <<EOF
$MARKER
## 闸门报告：$OUTCOME

- 提交: \`$SHORT\`
- run id: \`$RUN_ID\`
- 触发事件: \`$EVENT\`

<details><summary>verify 输出（尾部 80 行）</summary>

\`\`\`
$TAIL
\`\`\`

</details>
EOF
)"

post_once() {
  local list="$1" patch_base="$2" existing
  existing="$(gh api --paginate "$list" --jq "[.[] | select(.body != null and (.body | contains(\"$MARKER\"))) | .id] | first // empty" | head -n 1)" || return 1
  if [ -n "$existing" ]; then
    gh api -X PATCH "$patch_base/$existing" -f "body=$BODY" >/dev/null || return 1
    echo "更新了已有评论 $existing"
  else
    gh api -X POST "$list" -f "body=$BODY" >/dev/null || return 1
    echo "新建了一条评论"
  fi
}

post_with_retry() {
  local attempt
  for attempt in 1 2 3; do
    if post_once "$1" "$2"; then
      echo "回写成功（第 $attempt 次尝试）"
      return 0
    fi
    echo "回写第 $attempt 次失败，重试"
    sleep $((attempt * 5))
  done
  echo "回写连续 3 次失败：本次结论没有送达"
  return 1
}

if [ "$EVENT" = "pull_request" ] && [ -n "${PR_NUMBER:-}" ]; then
  post_with_retry "repos/$REPO/issues/$PR_NUMBER/comments" "repos/$REPO/issues/comments"
else
  post_with_retry "repos/$REPO/commits/$SHA/comments" "repos/$REPO/comments"
fi
