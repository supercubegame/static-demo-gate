// \u7eaf\u6838\u5fc3\uff1a\u4e0d\u78b0 I/O\uff0c\u4e0d\u7528\u7cfb\u7edf\u65f6\u95f4\uff0c\u4e0d\u7528\u672a\u64ad\u79cd\u7684\u968f\u673a\u3002\n// \u540c\u6837\u8f93\u5165\u5fc5\u7136\u540c\u6837\u8f93\u51fa\uff0c\u6240\u4ee5\u95f8\u95e8\u53ef\u4ee5\u76f4\u63a5\u5728 node \u91cc\u65ad\u8a00\u5b83\u3002\n
export function initialState() {
  return Object.freeze({ count: 0 });
}

export function bump(state, by = 1) {
  return Object.freeze({ ...state, count: state.count + by });
}

export function label(state) {
  return `Clicks: ${state.count}`;
}
