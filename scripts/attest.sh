#!/usr/bin/env bash
# 「送不出结论的闸门等于没跑」的独立核对：回头去 API 上找那条评论。
# 四个关键设计：两条通道都查；钉在本次运行上（marker 与 run id 同时命中）；轮询而不是睡一觉；自证。
set -euo pipefail

MARKER='<!-- gate-report:v1 -->'   # 耦合：与 report.sh 里的 MARKER 必须逐字相同
CONTROL_MARKER='<!-- gate-report:definitely-not-here -->'
REPO="${GITHUB_REPOSITORY:?}"
RUN_ID="${GITHUB_RUN_ID:?}"
SHA="${HEAD_SHA:?}"

count_hits() {
  local m="$1" a=0 b=0
  local jq_filter="[.[] | select(.body != null and (.body | contains(\"$m\")) and (.body | contains(\"$RUN_ID\")))] | length"
  a="$(gh api --paginate "repos/$REPO/commits/$SHA/comments" --jq "$jq_filter" | awk '{s+=$1} END {print s+0}')"
  if [ -n "${PR_NUMBER:-}" ]; then
    b="$(gh api --paginate "repos/$REPO/issues/$PR_NUMBER/comments" --jq "$jq_filter" | awk '{s+=$1} END {print s+0}')"
  fi
  echo $((a + b))
}

control="$(count_hits "$CONTROL_MARKER")"
if [ "$control" != "0" ]; then
  echo "自证失败：查找器在一个必然不存在的 marker 上返回了 $control 条"
  exit 1
fi
echo "自证通过：不存在的 marker 返回 0 条"

for i in $(seq 1 20); do
  hits="$(count_hits "$MARKER")"
  if [ "$hits" -gt 0 ]; then
    echo "结论已送达：命中 $hits 条（第 $i 次轮询）"
    exit 0
  fi
  sleep 6
done

echo "本次运行（run id $RUN_ID）找不到任何带 marker 的评论：结论没有送达，当作这次没跑"
exit 1
