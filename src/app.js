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

// \u53ea\u8bfb\u8bca\u65ad\u51fa\u53e3\uff1a\u5b57\u6bb5\u53ef\u4ee5\u589e\u52a0\uff0c\u4e0d\u80fd\u5220\u6539\uff08\u89c1 AGENTS.md\uff09\u3002
window.__diagnostics = () => ({
  count: state.count,
  label: label(state),
  build: document.documentElement.dataset.build,
});
