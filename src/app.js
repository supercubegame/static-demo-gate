import { initialState, bump, label } from './core/counter.js';

let state = initialState();
const labelEl = document.getElementById('label');
const btn = document.getElementById('bump');

function render() {
  labelEl.textContent = label(state);
}

btn.addEventListener('click', () => {
  state = bump(state);
  render();
});

render();

// 只读诊断出口：字段可以增加，不能删改（见 AGENTS.md）。
window.__diagnostics = () => ({
  count: state.count,
  label: label(state),
  build: document.documentElement.dataset.build,
});
