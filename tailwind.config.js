/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/**/*.{ts,tsx,html}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        msi: {
          bg:     '#141414',
          surface:'#1a1a1a',
          panel:  '#1f1f1f',
          card:   '#242424',
          border: '#2e2e2e',
          line:   '#333333',
          text:   '#e8e8e8',
          sub:    '#a0a0a0',
          muted:  '#5a5a5a',
          accent: '#e85d04',
          amber:  '#f0a500',
          green:  '#22c55e',
          red:    '#ef4444',
          blue:   '#3b82f6',
        },
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'Courier New', 'monospace'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
