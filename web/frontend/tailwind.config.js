/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // 山水长卷：墨、纸、朱砂与靛蓝。沿用语义色名，保证已有交互状态一致。
        // ⚠️ 键名刻意避开 Tailwind 内置色板名 —— 用字符串覆盖内置色板会把整档
        // {50..950} 静默替换掉（见 docs/requirements/11-tailwind-color-token-fix.md，
        // 守卫工具 tools/check_tailwind_tokens.py）。
        paper: '#F9F8F4',
        sheet: '#FFFEFB',
        rule: '#DBDCD9',
        ink: '#182840',
        'ink-muted': '#596575',
        'stamp-blue': '#234978',
        'stamp-red': '#AE3D27',
        'stamp-green': '#1D6961',
        'stamp-amber': '#8A5418',
      },
    },
  },
  plugins: [],
}
