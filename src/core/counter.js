// 纯核心：不碰 I/O，不用系统时间，不用未播种的随机。
// 同样输入必然同样输出，所以闸门可以直接在 node 里断言它。

export function initialState() {
  return Object.freeze({ count: 0 });
}

export function bump(state, by = 1) {
  return Object.freeze({ ...state, count: state.count + by });
}

export function label(state) {
  return `Clicks: ${state.count}`;
}
